import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { parseEnv } from "node:util";
import { TLSSocket, checkServerIdentity } from "node:tls";

// Reviewed SQL bytes. Never rewrite these fingerprints to fit live history.
const migrations = {
  "20261117000000_initial_catalog": "06ad32366580b99f0b26097c2601b1db8d5a2fbb95ce31ddb46e83e762f18ccd",
  "20261117010000_customer_auth": "a330e92e3bf1126ba5a67755a80954e3ecf11869a2933b5391212029f17c140c",
  "20261117020000_persistent_cart": "a380d8775c20a6c08923a86ad2f7f57771058955c5cbc68746283387dacf02f6",
  "20261118010000_checkout_orders": "5d15b15271c4b347e2bae9509a9c3b28623ccd4c8e932d6d77352183479c7cff",
  "20261121000000_razorpay_payments": "0e57313b41c0a24143501b841b4d097ee45d8392586a0bdd9a86541b7d112191",
};

export async function checkoutTestConfig() {
  // Parse data without adding any variables to process.env or loading .env.local.
  const env = parseEnv(await readFile(new URL("../.env.test.local", import.meta.url), "utf8"));
  const keys = ["COMMERCEHUB_TEST_DATABASE_URL", "COMMERCEHUB_TEST_DATABASE_CONFIRM", "COMMERCEHUB_TEST_PROJECT_CONFIRM", "COMMERCEHUB_TEST_DATABASE_HOST"];
  assert(Object.keys(env).every(key => keys.includes(key)));
  if (!env.COMMERCEHUB_TEST_DATABASE_URL) return null;
  const target = new URL(env.COMMERCEHUB_TEST_DATABASE_URL);
  const database = decodeURIComponent(target.pathname.slice(1));
  assert(["postgres:", "postgresql:"].includes(target.protocol));
  assert.equal(database, "commercehub_test");
  assert.equal(env.COMMERCEHUB_TEST_DATABASE_CONFIRM, database);
  assert.equal(env.COMMERCEHUB_TEST_PROJECT_CONFIRM, "commercehub-test");
  assert.equal(decodeURIComponent(target.username), "commercehub_sql_runner_restricted");
  assert(target.password && !/[<>]/.test(env.COMMERCEHUB_TEST_DATABASE_URL));
  assert.equal(target.hostname, env.COMMERCEHUB_TEST_DATABASE_HOST);
  assert(target.hostname.endsWith(".neon.tech") && !target.hostname.includes("-pooler."));
  assert(!target.port || target.port === "5432"); assert(!target.hash);
  assert.equal(target.searchParams.get("sslmode"), "verify-full");
  for (const key of target.searchParams.keys()) {
    assert(["sslmode", "channel_binding", "connect_timeout"].includes(key));
    assert.equal(target.searchParams.getAll(key).length, 1);
  }
  if (process.env.DATABASE_URL) {
    assert.notEqual(database, decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.slice(1)));
  }
  return { connectionString: env.COMMERCEHUB_TEST_DATABASE_URL, database };
}

export async function reviewedTestMigrations() {
  const directory = new URL("../prisma/migrations/", import.meta.url);
  const names = (await readdir(directory, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  assert.deepEqual(names, Object.keys(migrations));
  const result = [];
  for (const name of names) {
    const bytes = await readFile(new URL(`${name}/migration.sql`, directory));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), migrations[name]);
    result.push({ name, sql: bytes.toString("utf8") });
  }
  return result;
}

// Called only by an explicit live mode, never at import time.
async function targetPreflight(pool, database, report, info, verifyState) {
  const check = (label, passed) => {
    report(label, passed);
    if (!passed) throw new Error("Safety preflight stopped on mismatch.");
  };
  const client = await pool.connect();
  try {
    // Inspect the SAME checked-out pg connection used for all metadata queries.
    // Neon terminates client TLS at its proxy; pg_stat_ssl describes the backend
    // hop and cannot attest to this client's encryption or certificate checks.
    const target = new URL(pool.options.connectionString);
    const socket = client.connection?.stream;
    const ssl = client.connectionParameters?.ssl;
    check("driver destination matches pinned direct hostname", client.connectionParameters?.host === target.hostname);
    check("verify-full with certificate verification enabled", target.searchParams.get("sslmode") === "verify-full" &&
      process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0" && Boolean(ssl) && ssl.rejectUnauthorized !== false);
    check("default driver hostname verification enabled", typeof ssl === "object" &&
      (ssl.checkServerIdentity === undefined || ssl.checkServerIdentity === checkServerIdentity));
    check("same live connection is an encrypted TLS socket", socket instanceof TLSSocket && socket.encrypted === true && !socket.destroyed);
    check("peer certificate authorized without errors", socket.authorized === true && !socket.authorizationError);
    check("TLS SNI matches pinned hostname", socket.servername === target.hostname);
    check("peer certificate matches pinned hostname", checkServerIdentity(target.hostname, socket.getPeerCertificate()) === undefined);
    check("TLS protocol is 1.2 or 1.3", ["TLSv1.2", "TLSv1.3"].includes(socket.getProtocol()));
    await client.query("BEGIN READ ONLY");
    check("read-only transaction", (await client.query("SHOW transaction_read_only")).rows[0].transaction_read_only === "on");
    const identity = (await client.query(`SELECT current_database() AS db, current_user AS role,
      session_user AS login, current_schema() AS schema,
      (SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS tls`)).rows[0];
    check("actual database commercehub_test", identity.db === database);
    check("current role commercehub_sql_runner_restricted", identity.role === "commercehub_sql_runner_restricted");
    check("login role commercehub_sql_runner_restricted", identity.login === "commercehub_sql_runner_restricted");
    check("current schema public", identity.schema === "public");
    info(identity.tls === true ? "backend pg_stat_ssl.ssl=true (informational only)" :
      identity.tls === false ? "backend pg_stat_ssl.ssl=false (proxy/backend hop; client TLS verified separately)" :
        "backend pg_stat_ssl unavailable (client TLS verified separately)");
    const permissions = (await client.query(`SELECT
      has_database_privilege(current_user,current_database(),'CONNECT') AS connect,
      has_database_privilege(current_user,current_database(),'CREATE') AS create_schema,
      has_schema_privilege(current_user,'public','USAGE') AS schema_usage,
      has_schema_privilege(current_user,'public','CREATE') AS schema_create,
      has_language_privilege(current_user,'plpgsql','USAGE') AS language_usage,
      has_function_privilege(current_user,'pg_catalog.gen_random_uuid()','EXECUTE') AS uuid_execute,
      has_function_privilege(current_user,'pg_catalog.hashtextextended(text,bigint)','EXECUTE') AS hash_execute,
      has_function_privilege(current_user,'pg_catalog.pg_advisory_xact_lock(bigint)','EXECUTE') AS lock_execute`)).rows[0];
    for (const [permission, allowed] of Object.entries(permissions)) {
      // Only the original empty-target bootstrap needs schema creation grants.
      if (verifyState !== verifyEmpty && ["create_schema", "schema_create"].includes(permission)) continue;
      check(`required privilege ${permission}`, allowed === true);
    }
    const role = (await client.query(`SELECT rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AS restricted,
      NOT EXISTS (SELECT 1 FROM pg_roles r WHERE (r.rolname='neon_superuser' OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
        AND pg_has_role(current_user,r.oid,'MEMBER')) AS no_admin_membership
      FROM pg_roles WHERE rolname=current_user`)).rows[0];
    check("LOGIN without unnecessary administrative role attributes", role?.restricted === true);
    check("no administrative memberships including neon_superuser", role?.no_admin_membership === true);
    await verifyState(client, check);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

async function verifyEmpty(client, check) {
    const history = (await client.query("SELECT to_regclass('public._prisma_migrations') IS NULL AS absent")).rows[0];
    check("no Prisma migration history table", history.absent === true);
    const occupied = await client.query(`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      UNION ALL SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND t.typtype IN ('e','d')
      UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' LIMIT 1`);
    if (occupied.rowCount !== 0) {
      const objects = await client.query(`
        SELECT 'relation' AS kind, n.nspname AS schema_name,
              c.relname AS object_name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname !~ '^pg_'
          AND n.nspname <> 'information_schema'

        UNION ALL

        SELECT 'type', n.nspname, t.typname
        FROM pg_type t
        JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname !~ '^pg_'
          AND n.nspname <> 'information_schema'
          AND t.typtype IN ('e', 'd')

        UNION ALL

        SELECT 'function', n.nspname, p.proname
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname !~ '^pg_'
          AND n.nspname <> 'information_schema'

        ORDER BY kind, schema_name, object_name
        LIMIT 30
      `);

      console.log(
        "INFO: existing test database objects:",
        objects.rows
      );
    }
    const paymentTables = await client.query(`
      SELECT
        to_regclass('public."PaymentAttempt"') IS NOT NULL
          AS payment_attempt_exists
    `);

    console.log(
      "INFO: PaymentAttempt table exists:",
        paymentTables.rows[0].payment_attempt_exists
    );
    check("empty database: no user relations, enums/domains or functions", occupied.rowCount === 0);
}

export async function checkoutTestPreflight(pool, database, report = () => {}, info = () => {}) {
  return targetPreflight(pool, database, report, info, verifyEmpty);
}

export async function checkoutTestContinuationPreflight(pool, database, report = () => {}, info = () => {}) {
  const reviewed = await reviewedTestMigrations();
  const { verifyMigratedSchema } = await import("./checkout-test-schema.mjs");
  return targetPreflight(pool, database, report, info, (client, check) => verifyMigratedSchema(client, reviewed, check));
}
