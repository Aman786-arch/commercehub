import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import pg from "pg";
import { isolatedTestEnvironment, assertTestSocketDestination, installTestNetworkGuard, cleanupFixtureCartItems, finishConcurrent, warmTestPool, testPoolOptions, testTransactionBudget, withTestTransactionBudget, safeFailure } from "./checkout-test-runtime.mjs";

test("test environment removes application/pg/provider credentials and disables both flags without changing parent", () => {
  const source = { DATABASE_URL: "synthetic-app-url", DIRECT_URL: "synthetic-direct-url", PGDATABASE: "production", PGSERVICE: "service", PGOPTIONS: "unsafe", RAZORPAY_KEY_SECRET: "synthetic", NEXT_PUBLIC_RAZORPAY_KEY_ID: "synthetic", NODE_OPTIONS: "--require unsafe", commercehub_payments_enabled: "true", NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "true", PATH: "preserved" };
  const env = isolatedTestEnvironment(source);
  assert.deepEqual(env, { PATH: "preserved", NODE_OPTIONS: "--conditions=react-server", COMMERCEHUB_PAYMENTS_ENABLED: "false", NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "false" });
  assert.equal(source.DATABASE_URL, "synthetic-app-url");
});
test("socket guard accepts pg call forms and rejects other hosts, ports and paths before connecting", () => {
  const host = "ep-offline.neon.tech";
  for (const args of [[5432, host], [{ host, port: 5432 }], [[{ host, port: "5432" }]]]) assertTestSocketDestination(args, host);
  for (const args of [[5432, "production.neon.tech"], [443, host], [{ path: "socket" }], ["socket"], [{ host, port: 5432, path: "socket" }]]) assert.throws(() => assertTestSocketDestination(args, host));
});
test("HTTP and wrong-destination sockets are denied without opening a connection", async () => {
  const restore = installTestNetworkGuard("ep-offline.neon.tech");
  const socket = new net.Socket();
  try {
    for (const send of [http.get, http.request, https.get, https.request]) assert.throws(() => send("https://api.razorpay.com"), /TEST_HTTP_FORBIDDEN/);
    await assert.rejects(() => fetch("https://api.razorpay.com"), /TEST_HTTP_FORBIDDEN/);
    assert.throws(() => socket.connect(5432, "production.neon.tech"), /TEST_SOCKET_HOST_FORBIDDEN/);
  } finally { socket.destroy(); restore(); }
});

const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
function cleanupPool(records, failDelete = false, failRollback = false) {
  const queries = []; let pending; let releaseError;
  return { records, queries, get releaseError() { return releaseError; }, async connect() { return {
    async query(sql, values) {
      queries.push(sql);
      if (sql === "BEGIN") pending = [...records];
      else if (sql.startsWith("DELETE")) {
        assert(sql.includes('public."CartItem"'));
        assert(sql.includes('item.id=fixture.id AND item."cartId"=fixture."cartId" AND item."variantId"=fixture."variantId"'));
        const rows = JSON.parse(values[0]);
        pending = pending.filter(item => !rows.some(row => ["id", "cartId", "variantId"].every(k => row[k] === item[k])));
        if (failDelete) throw Object.assign(new Error("synthetic failure"), { code: "57014" });
      } else if (sql === "COMMIT") records.splice(0, records.length, ...pending);
      else if (sql === "ROLLBACK" && failRollback) throw new Error("connection lost");
    }, release(error) { releaseError = error; },
  }; } };
}
test("cleanup deletes only recorded exact CartItem tuples and leaves previous runs untouched", async () => {
  const fixture = { id, cartId: id, variantId: id };
  const unrelated = { id: other, cartId: id, variantId: id };
  const records = [fixture, unrelated]; const pool = cleanupPool(records);
  await cleanupFixtureCartItems(pool, [fixture]);
  assert.deepEqual(records, [unrelated]);
  assert.equal(pool.queries.filter(q => q.startsWith("DELETE")).length, 1);
  assert(pool.queries.includes("SET LOCAL lock_timeout = '5s'"));
  assert(pool.queries.includes("SET LOCAL statement_timeout = '15s'"));
  await cleanupFixtureCartItems(pool, [fixture]);
  assert.deepEqual(records, [unrelated]);
  const before = pool.queries.length;
  await assert.rejects(() => cleanupFixtureCartItems(pool, [{ id }]));
  assert.equal(pool.queries.length, before);
});
test("cleanup deletion failure rolls back and preserves all fixtures", async () => {
  const records = [{ id, cartId: id, variantId: id }];
  const pool = cleanupPool(records, true);
  await assert.rejects(() => cleanupFixtureCartItems(pool, records), /synthetic failure/);
  assert.equal(records.length, 1);
  assert.equal(pool.queries.at(-1), "ROLLBACK");
  assert(!pool.queries.includes("COMMIT"));
  assert.equal(pool.releaseError, undefined);
});
test("cleanup discards connection if rollback fails and does not mask the original error", async () => {
  const records = [{ id, cartId: id, variantId: id }];
  const pool = cleanupPool(records, true, true);
  await assert.rejects(() => cleanupFixtureCartItems(pool, records), error => error.code === "57014");
  assert(pool.releaseError instanceof Error);
  assert.equal(records.length, 1);
});
test("test transaction facade retains real client/isolation but scopes stress-test budgets", async () => {
  const calls = [];
  const real = { $transaction(work, options) { assert.equal(this, real); calls.push(options); return work; }, $disconnect() { assert.equal(this, real); } };
  const isolated = withTestTransactionBudget(real);
  const work = () => {};
  assert.equal(isolated.$transaction(work, { isolationLevel: "ReadCommitted", maxWait: 5000, timeout: 20000 }), work);
  assert.deepEqual(calls[0], { isolationLevel: "ReadCommitted", ...testTransactionBudget });
  const batch = []; isolated.$transaction(batch, { isolationLevel: "Serializable" });
  assert.deepEqual(calls[1], { isolationLevel: "Serializable" });
  isolated.$disconnect();
  assert.equal(testPoolOptions.idleTimeoutMillis, 0);
  assert.equal(testPoolOptions.maxLifetimeSeconds, 0);
});
test("failure diagnostics classify P2028 without emitting private messages", () => {
  assert.deepEqual(safeFailure({ code: "P2028", message: "secret URL", meta: { error: "Unable to start a transaction in the given time" } }), { code: "P2028", reason: "transaction_start_timeout" });
  assert.equal(safeFailure({ code: "P2028", message: "Transaction already closed: expired transaction" }).reason, "transaction_execution_timeout");
  assert.equal(safeFailure({ code: "P2028" }).reason, "transaction_closed_or_unknown");
  assert(!JSON.stringify(safeFailure({ message: "private-password" })).includes("private-password"));
});
test("concurrent test failure drains all operations before cleanup can start", async () => {
  let complete;
  const pending = new Promise(resolve => { complete = resolve; });
  let finished = false;
  const result = finishConcurrent([Promise.reject(new Error("synthetic failure")), pending]).finally(() => { finished = true; });
  const assertion = assert.rejects(result, /synthetic failure/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  complete("done");
  await assertion;
  assert.deepEqual(await finishConcurrent([Promise.resolve(1), Promise.resolve(2)]), [1, 2]);
});

class OfflineClient extends EventEmitter {
  _queryable = true;
  _ending = false;
  connect(callback) { queueMicrotask(() => callback(null)); }
  end(callback) { queueMicrotask(() => { this.emit("end"); callback?.(); }); }
  ref() {}
  unref() {}
}
test("installed pg Pool awaits asynchronous connection verification before handing out clients", async () => {
  let verify;
  const gate = new Promise(resolve => { verify = resolve; });
  let borrowed = false;
  const pool = new pg.Pool({ Client: OfflineClient, onConnect: () => gate });
  const connecting = pool.connect().then(client => { borrowed = true; return client; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(borrowed, false);
  verify();
  const client = await connecting;
  client.release();
  await pool.end();
});
test("installed pg Pool never lends a connection after verification rejects", async () => {
  const pool = new pg.Pool({ Client: OfflineClient, onConnect: async () => { throw new Error("safety mismatch"); } });
  await assert.rejects(() => pool.connect(), /safety mismatch/);
  assert.equal(pool.totalCount, 0);
  await pool.end();
});
test("pool warmup stops after a failed first wave and releases only its successful client", async () => {
  const released = [];
  let calls = 0;
  const pool = { async connect() {
    const index = calls++;
    if (index === 1) throw new Error("safety mismatch");
    return { release() { released.push(index); } };
  } };
  await assert.rejects(() => warmTestPool(pool, 3), /safety mismatch/);
  assert.equal(calls, 2, "A failed wave must prevent later connection attempts");
  assert.deepEqual(released, [0]);
});
test("pool warmup drains a failed later wave and releases all acquired clients", async () => {
  const released = [];
  let calls = 0;
  let finishSibling;
  const sibling = new Promise(resolve => { finishSibling = resolve; });
  const pool = { async connect() {
    const index = calls++;
    if (index === 2) throw new Error("safety mismatch");
    if (index === 3) await sibling;
    return { release() { released.push(index); } };
  } };
  const rejection = assert.rejects(warmTestPool(pool, 6), /safety mismatch/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 4);
  assert.deepEqual(released, [], "Wait for in-flight verification before releasing held clients");
  finishSibling();
  await rejection;
  assert.deepEqual(released, [0, 1, 3]);
  assert.equal(calls, 4, "No wave after the failure may start");
});
test("successful pool warmup holds verified clients until all waves finish", async () => {
  let calls = 0;
  const released = [];
  const pool = { async connect() {
    assert.deepEqual(released, []);
    const index = calls++;
    return { release() { released.push(index); } };
  } };
  await warmTestPool(pool, 5);
  assert.equal(calls, 5);
  assert.deepEqual(released, [0, 1, 2, 3, 4]);
});
