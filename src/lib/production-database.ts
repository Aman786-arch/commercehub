import { TLSSocket, checkServerIdentity } from "node:tls";
import { productionTarget } from "./deployment-policy";

export type GuardConnection = {
  connection?: { stream?: unknown };
  connectionParameters?: { host?: string; ssl?: { rejectUnauthorized?: boolean; checkServerIdentity?: unknown } };
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
};

/** Runs in pg's awaited onConnect hook, before Prisma can borrow the connection. */
export async function verifyProductionConnection(client: GuardConnection, env: NodeJS.ProcessEnv, purpose: "runtime" | "schema" = "runtime") {
  const target = productionTarget(env, purpose);
  const socket = client.connection?.stream;
  const ssl = client.connectionParameters?.ssl;
  const check = (ok: unknown) => { if (!ok) throw new Error("Production database connection rejected."); };
  check(client.connectionParameters?.host === target.hostname);
  check(ssl && ssl.rejectUnauthorized !== false && (ssl.checkServerIdentity === undefined || ssl.checkServerIdentity === checkServerIdentity));
  check(socket instanceof TLSSocket);
  const tls = socket as TLSSocket;
  check(tls.encrypted && !tls.destroyed && tls.authorized && !tls.authorizationError);
  check(tls.servername === target.hostname && ["TLSv1.2", "TLSv1.3"].includes(tls.getProtocol() ?? ""));
  check(checkServerIdentity(target.hostname, tls.getPeerCertificate()) === undefined);
  try {
    await client.query("BEGIN READ ONLY");
    const identity = (await client.query(`SELECT current_database() AS db, current_user AS role, session_user AS login,
      current_schema() AS schema, current_setting('transaction_read_only') AS read_only,
      current_setting('search_path') AS search_path`)).rows[0];
    check(identity.db === target.database && identity.role === target.role && identity.login === target.role && identity.schema === "public" && identity.read_only === "on");
    check(['"$user", public', "public"].includes(String(identity.search_path)));
    const role = (await client.query(`SELECT rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AS restricted,
      NOT EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname <> current_user AND
        (r.rolname IN ('neon_superuser','commercehub_schema_owner') OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
        AND r.rolname <> current_user AND pg_has_role(current_user,r.oid,'MEMBER')) AS no_admin_membership,
      has_database_privilege(current_user,current_database(),'CREATE') AS database_create,
      has_schema_privilege(current_user,'public','CREATE') AS schema_create
      FROM pg_roles WHERE rolname=current_user`)).rows[0];
    check(role?.restricted === true && role.no_admin_membership === true);
    if (purpose === "schema") {
      check(role.database_create === true && role.schema_create === true);
      const ownership = (await client.query(`SELECT
        pg_get_userbyid((SELECT datdba FROM pg_database WHERE datname=current_database()))=current_user AS owns_database,
        pg_has_role(current_user,(SELECT nspowner FROM pg_namespace WHERE nspname='public'),'USAGE') AS owns_schema`)).rows[0];
      check(ownership?.owns_database === true && ownership.owns_schema === true);
    }
    if (purpose === "runtime") {
      check(role.database_create === false && role.schema_create === false);
      const owned = (await client.query(`SELECT EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)) AS owns_relation`)).rows[0];
      check(owned.owns_relation === false);
    }
    const schemas = (await client.query("SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('public','information_schema')")).rows;
    check(schemas.length === 0);
    await client.query("COMMIT");
  } catch {
    try { await client.query("ROLLBACK"); } catch { /* pg discards failed onConnect clients. */ }
    throw new Error("Production database identity/role verification failed.");
  }
}
