import assert from "node:assert/strict";
import { test } from "node:test";
import { TLSSocket } from "node:tls";
import { createHash } from "node:crypto";
import { reviewedTestMigrations, checkoutTestPreflight, checkoutTestContinuationPreflight } from "./checkout-test-config.mjs";
import { schemaManifest } from "./checkout-test-schema.mjs";

const reviewed = await reviewedTestMigrations();
const manifest = schemaManifest(reviewed);
const host = "ep-offline-test.neon.tech";
function fakePool(change = {}) {
  const queries = [];
  const socket = new TLSSocket();
  Object.assign(socket, { authorized: true, servername: host });
  socket.getPeerCertificate = () => ({ subjectaltname: `DNS:${host}` });
  socket.getProtocol = () => "TLSv1.3";
  const history = reviewed.map(m => ({ migration_name: m.name, checksum: createHash("sha256").update(m.sql).digest("hex"), finished_at: new Date(), rolled_back_at: null, applied_steps_count: 1 }));
  change.history?.(history);
  const client = {
    connection: { stream: socket }, connectionParameters: { host, ssl: {} },
    release() { socket.destroy(); },
    async query(sql, args) {
      queries.push(sql);
      // Offline safety model rejects any non-transaction mutation.
      assert(/^(SELECT|SHOW|BEGIN READ ONLY|COMMIT|ROLLBACK)/.test(sql.trim()));
      let rows = [];
      if (sql.startsWith("SHOW")) rows = [{ transaction_read_only: "on" }];
      else if (sql.includes("current_database() AS db")) rows = [{ db: change.database ?? "commercehub_test", role: change.role ?? "commercehub_sql_runner_restricted", login: change.login ?? "commercehub_sql_runner_restricted", schema: "public", tls: false }];
      else if (sql.includes("AS connect")) rows = [{ connect: true, create_schema: false, schema_usage: true, schema_create: false, language_usage: true, uuid_execute: true, hash_execute: true, lock_execute: true }];
      else if (sql.includes("AS restricted")) rows = [{ restricted: change.restricted ?? true, no_admin_membership: change.adminMembership !== true }];
      else if (sql.includes("AS present")) rows = [{ present: change.noHistory !== true }];
      else if (sql.includes("AS absent")) rows = [{ absent: false }];
      else if (sql.includes("FROM public._prisma_migrations")) rows = history;
      else if (sql.includes("c.relname AS name")) rows = [...manifest.tables.map(t => ({ name: t.name, kind: "r", no_rls: true })), ...manifest.indexes.map(name => ({ name, kind: "i", valid: true }))].filter(r => r.name !== change.missing);
      else if (sql.includes("SELECT attname")) rows = manifest.tables.find(t => args[0] === `public."${t.name}"`).columns.filter(c => c !== change.column).map(attname => ({ attname }));
      else if (sql.includes("has_table_privilege")) rows = [{ allowed: true }];
      else if (sql.includes("FROM pg_index x")) rows = manifest.indexDetails.filter(i => i.name !== change.missing).map(i => ({ ...i, table_name: i.table, unique: change.nonunique ? false : i.unique }));
      else if (sql.includes("AS safe")) rows = [{ safe: change.cleanupCascade !== true }];
      else if (sql.includes("SELECT conname")) rows = manifest.constraints.filter(c => c !== change.missing).map(conname => ({ conname, relation: `"${manifest.constraintTables[conname]}"` }));
      else if (sql.includes("SELECT proname")) rows = manifest.functionDetails.filter(c => c.name !== change.missing).map(f => ({ proname: f.name, prosrc: change.changedFunction ? "BEGIN RETURN NULL; END;" : f.body, prosecdef: false, proconfig: ["search_path=public, pg_temp"], returns: "trigger" }));
      else if (sql.includes("SELECT tgname")) rows = manifest.triggerDetails.filter(c => c.name !== change.missing).map(t => ({ tgname: t.name, table_name: change.wrongTriggerTable ? "User" : t.table, function_name: t.function, tgenabled: "O", tgdeferrable: t.deferred, tginitdeferred: t.deferred }));
      else if (sql.includes("array_agg")) rows = manifest.enums.filter(e => e.name !== change.missing);
      else if (!["BEGIN READ ONLY", "COMMIT", "ROLLBACK"].includes(sql)) assert.fail(`Unhandled offline query: ${sql}`);
      return { rows, rowCount: rows.length };
    },
  };
  if (change.tls) socket.authorized = false;
  if (change.host) client.connectionParameters.host = "wrong.neon.tech";
  return { options: { connectionString: `postgresql://commercehub_sql_runner_restricted:fake@${host}/commercehub_test?sslmode=verify-full` }, connect: async () => client, queries };
}

test("manifest covers all five reviewed migrations and retention guards", () => {
  assert.equal(reviewed.length, 5);
  assert.equal(manifest.tables.length, 17);
  assert.equal(manifest.enums.length, 3);
  assert.equal(manifest.functions.length, 3);
  assert.equal(manifest.triggers.length, 3);
  assert(manifest.constraints.includes("PaymentAttempt_orderId_fkey"));
  assert(manifest.indexes.includes("PaymentAttempt_gatewayPaymentId_key"));
});
test("continuation verifies migrated schema using read-only metadata with no CREATE privileges", async () => {
  const pool = fakePool();
  await checkoutTestContinuationPreflight(pool, "commercehub_test");
  assert(pool.queries.includes("BEGIN READ ONLY"));
  assert.equal(pool.queries.at(-1), "COMMIT");
});
test("original empty-database guard rejects a migrated database", async () => {
  // Empty mode still requires migration privileges and absent history.
  const pool = fakePool();
  const original = pool.connect;
  pool.connect = async () => {
    const client = await original(); const query = client.query.bind(client);
    client.query = async (...args) => {
      const result = await query(...args);
      if (args[0].includes("AS connect")) Object.assign(result.rows[0], { create_schema: true, schema_create: true });
      return result;
    };
    return client;
  };
  await assert.rejects(() => checkoutTestPreflight(pool, "commercehub_test"));
  assert.equal(pool.queries.at(-1), "ROLLBACK");
  assert(pool.queries.some(q => q.includes("AS absent")));
});
for (const [name, change] of Object.entries({
  "wrong current role": { role: "owner" }, "wrong login": { login: "owner" }, "admin membership": { adminMembership: true },
  "modified function": { changedFunction: true }, "retargeted trigger": { wrongTriggerTable: true },
  "nonunique index": { nonunique: true }, "cleanup cascade": { cleanupCascade: true },
  "unverified TLS": { tls: true }, "wrong destination": { host: true },
  "wrong database": { database: "commercehub_dev" }, "admin role": { restricted: false },
  "missing history": { history: h => h.pop() }, "extra history": { history: h => h.push(h[0]) },
  "wrong checksum": { history: h => { h[0].checksum = "bad"; } },
  "unfinished migration": { history: h => { h[0].finished_at = null; } },
  "rolled back migration": { history: h => { h[0].rolled_back_at = new Date(); } },
  "missing payment table": { missing: "PaymentAttempt" }, "missing column": { column: "gatewayPaymentId" },
  "missing unique index": { missing: "PaymentAttempt_gatewayPaymentId_key" },
  "missing constraint": { missing: "Order_status_evidence" },
  "missing function": { missing: "commercehub_order_guard" },
  "disabled trigger": { missing: "Order_guard" }, "missing enum": { missing: "PaymentAttemptStatus" },
})) test(`continuation fails closed: ${name}`, async () => {
  const pool = fakePool(change);
  await assert.rejects(() => checkoutTestContinuationPreflight(pool, "commercehub_test"));
  assert(!pool.queries.includes("COMMIT"));
});

test("direct-SQL bootstrap with absent history still verifies every schema object", async () => {
  const pool = fakePool({ noHistory: true });
  await checkoutTestContinuationPreflight(pool, "commercehub_test");
  assert.equal(pool.queries.at(-1), "COMMIT");
  assert(!pool.queries.some(q => q.includes("FROM public._prisma_migrations")));
  assert(pool.queries.some(q => q.includes("FROM pg_index x")));
});
test("absent history cannot excuse missing direct-SQL schema", async () => {
  const pool = fakePool({ noHistory: true, missing: "PaymentAttempt" });
  await assert.rejects(() => checkoutTestContinuationPreflight(pool, "commercehub_test"));
  assert.equal(pool.queries.at(-1), "ROLLBACK");
});
