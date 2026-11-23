import { TLSSocket, checkServerIdentity } from "node:tls";
import type { GuardConnection } from "@/lib/production-database";
import { exactOrigin } from "./config";
import { TEST_ENDPOINT } from "@/lib/deployment-policy";
export function demoRuntimeConfig(env = process.env) {
    const reject = () => { throw new Error("Dedicated demo runtime configuration rejected."); };
    if (env.DEMO_SERVICE_RUNTIME !== "isolated-demo-v1" || env.VERCEL || env.DATABASE_URL || env.DIRECT_URL || env.RAZORPAY_KEY_ID || env.RAZORPAY_KEY_SECRET || env.RAZORPAY_WEBHOOK_SECRET || env.COMMERCEHUB_TEST_DATABASE_URL || env.COMMERCEHUB_PAYMENTS_ENABLED === "true" || env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED === "true" || env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
        reject();
    if (!env.DEMO_DATABASE_URL || !env.DEMO_DATABASE_HOST)
        reject();
    const url = new URL(env.DEMO_DATABASE_URL!);
    const hostname = env.DEMO_DATABASE_HOST!;
    if (hostname === TEST_ENDPOINT || hostname === env.COMMERCEHUB_PRODUCTION_DATABASE_HOST || Object.keys(env).some(k => /^PG|^COMMERCEHUB_TEST_|^COMMERCEHUB_SCHEMA_|^DEMO_SCHEMA_|^NEXT_PUBLIC_.*(?:DEMO|RAZORPAY)/i.test(k)))
        reject();
    if (!/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(hostname) || hostname.includes("-pooler") || url.hostname !== hostname || url.port && url.port !== "5432" || url.protocol !== "postgresql:" || decodeURIComponent(url.pathname) !== "/commercehub_demo" || decodeURIComponent(url.username) !== "commercehub_demo_runtime" || !url.password || /[<>]/.test(env.DEMO_DATABASE_URL!) || url.searchParams.get("sslmode") !== "verify-full" || url.hash || [...url.searchParams.keys()].some(k => k !== "sslmode" || url.searchParams.getAll(k).length !== 1))
        reject();
    if ((env.DEMO_SERVICE_SHARED_SECRET?.length ?? 0) < 48 || (env.DEMO_SESSION_SECRET?.length ?? 0) < 48 || (env.DEMO_RAZORPAY_WEBHOOK_SECRET?.length ?? 0) < 32 || !/^rzp_test_[A-Za-z0-9]+$/.test(env.DEMO_RAZORPAY_KEY_ID ?? "") || !env.DEMO_RAZORPAY_KEY_SECRET || env.DEMO_SESSION_SECRET === env.DEMO_SERVICE_SHARED_SECRET || env.DEMO_RAZORPAY_WEBHOOK_SECRET === env.DEMO_RAZORPAY_KEY_SECRET)
        reject();
    const local = env.NODE_ENV !== "production";
    return { connectionString: url.toString(), hostname, storefrontOrigin: exactOrigin(env.DEMO_STOREFRONT_ORIGIN ?? "", local), serviceOrigin: exactOrigin(env.DEMO_SERVICE_ORIGIN ?? "", local), sharedSecret: env.DEMO_SERVICE_SHARED_SECRET!, sessionSecret: env.DEMO_SESSION_SECRET!, keyId: env.DEMO_RAZORPAY_KEY_ID!, keySecret: env.DEMO_RAZORPAY_KEY_SECRET!, webhookSecret: env.DEMO_RAZORPAY_WEBHOOK_SECRET! };
}
/** Awaited for every physical pool connection, before queries can reach the adapter. */
export async function verifyDemoConnection(client: GuardConnection, config: {hostname:string}, purpose: "runtime" | "schema" = "runtime") {
    const socket = client.connection?.stream, ssl = client.connectionParameters?.ssl;
    const check = (v: unknown) => { if (!v)
        throw new Error("Demo database identity rejected."); };
    check(client.connectionParameters?.host === config.hostname && ssl && ssl.rejectUnauthorized !== false && (ssl.checkServerIdentity === undefined || ssl.checkServerIdentity === checkServerIdentity));
    check(socket instanceof TLSSocket);
    const tls = socket as TLSSocket;
    check(tls.authorized && tls.encrypted && !tls.destroyed && !tls.authorizationError && tls.servername === config.hostname && ["TLSv1.2", "TLSv1.3"].includes(tls.getProtocol() ?? "") && checkServerIdentity(config.hostname, tls.getPeerCertificate()) === undefined);
    try {
        await client.query("BEGIN READ ONLY");
        const r = (await client.query(`SELECT current_database() AS db,current_user AS role,session_user AS login,current_schema() AS schema,current_setting('search_path') AS path`)).rows[0];
        check(r.db === "commercehub_demo" && r.role === (purpose === "runtime" ? "commercehub_demo_runtime" : "commercehub_demo_schema_owner") && r.login === r.role && r.schema === "public" && ['"$user", public', "public"].includes(String(r.path)));
        const role = (await client.query(`SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AND rolcanlogin AS restricted,
      NOT EXISTS(SELECT 1 FROM pg_roles a WHERE a.rolname<>current_user AND (a.rolsuper OR a.rolcreatedb OR a.rolcreaterole OR a.rolreplication OR a.rolbypassrls OR a.rolname IN ('neon_superuser','commercehub_schema_owner','commercehub_demo_schema_owner')) AND pg_has_role(current_user,a.oid,'MEMBER')) AS no_admin,
      has_database_privilege(current_user,current_database(),'CREATE') AS db_create,has_schema_privilege(current_user,'public','CREATE') AS schema_create,
      EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user)) AS owns_relation,
      pg_get_userbyid((SELECT datdba FROM pg_database WHERE datname=current_database()))=current_user AS owns_database,
      pg_has_role(current_user,(SELECT nspowner FROM pg_namespace WHERE nspname='public'),'USAGE') AS owns_schema
      FROM pg_roles WHERE rolname=current_user`)).rows[0];
        check(role.restricted === true && role.no_admin === true);
        if (purpose === "runtime") check(role.db_create === false && role.schema_create === false && role.owns_relation === false);
        else check(role.db_create === true && role.schema_create === true && role.owns_database === true && role.owns_schema === true);
        await client.query("COMMIT");
    }
    catch {
        try {
            await client.query("ROLLBACK");
        }
        catch { }
        throw new Error("Demo database verification failed.");
    }
}
