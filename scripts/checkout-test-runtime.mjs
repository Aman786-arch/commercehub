import assert from "node:assert/strict";
import net from "node:net";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";

export function isolatedTestEnvironment(source) {
  const env = { ...source };
  for (const key of Object.keys(env)) {
    if (/^(?:PG|DATABASE_URL$|DIRECT_URL$|PRISMA_DATABASE_URL$|(?:NEXT_PUBLIC_)?RAZORPAY_)/i.test(key)) delete env[key];
    if (/^NODE_OPTIONS$|^(?:NEXT_PUBLIC_)?COMMERCEHUB_PAYMENTS_ENABLED$/i.test(key)) delete env[key];
  }
  return { ...env, NODE_OPTIONS: "--conditions=react-server", COMMERCEHUB_PAYMENTS_ENABLED: "false", NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "false" };
}

export function assertTestSocketDestination(args, hostname) {
  // net.createConnection uses a normalized argument array; pg uses (port, host).
  const values = Array.isArray(args[0]) ? args[0] : args;
  const first = values[0];
  const options = first && typeof first === "object" ? first : { port: first, host: values[1] };
  assert.equal(options.path, undefined, "TEST_SOCKET_PATH_FORBIDDEN");
  assert.equal(options.host, hostname, "TEST_SOCKET_HOST_FORBIDDEN");
  assert.equal(String(options.port), "5432", "TEST_SOCKET_PORT_FORBIDDEN");
}

export function installTestNetworkGuard(hostname) {
  const connect = net.Socket.prototype.connect;
  const request = http.request, get = http.get;
  const secureRequest = https.request, secureGet = https.get;
  const fetch = globalThis.fetch;
  const denied = () => { throw new Error("TEST_HTTP_FORBIDDEN"); };
  net.Socket.prototype.connect = function (...args) {
    assertTestSocketDestination(args, hostname);
    return Reflect.apply(connect, this, args);
  };
  http.request = http.get = https.request = https.get = denied;
  globalThis.fetch = async () => denied();
  syncBuiltinESMExports();
  return () => {
    net.Socket.prototype.connect = connect;
    http.request = request; http.get = get;
    https.request = secureRequest; https.get = secureGet;
    globalThis.fetch = fetch;
    syncBuiltinESMExports();
  };
}

// The pg onConnect hook verifies TLS, role, migration history and the full
// schema on every new physical connection. This can take several seconds on
// Neon; a 5-second acquisition deadline is too short for that test-only work.
export const testPoolOptions = Object.freeze({ max: 8, connectionTimeoutMillis: 30_000, idleTimeoutMillis: 0, maxLifetimeSeconds: 0 });
export const testTransactionBudget = Object.freeze({ maxWait: 15_000, timeout: 120_000 });

// Only the isolated runner injects this facade. Keep real Prisma transactions,
// isolation levels, SQL and locks; production's 5s/20s limits remain unchanged.
export function withTestTransactionBudget(prisma) {
  return new Proxy(prisma, { get(target, key) {
    if (key === "$transaction") return (work, options) => target.$transaction(work,
      Array.isArray(work) ? options : { ...options, ...testTransactionBudget });
    const value = Reflect.get(target, key, target);
    return typeof value === "function" ? value.bind(target) : value;
  } });
}

export function safeFailure(error) {
  const code = typeof error?.code === "string" && /^(?:P\d{4}|[A-Z0-9]{5}|ERR_[A-Z0-9_]+)$/.test(error.code) ? error.code : "DETAILS_SUPPRESSED";
  const message = `${error?.message ?? ""} ${error?.meta?.error ?? ""}`;
  const reason = code !== "P2028" ? "unspecified" : /expired transaction|execution.*timeout/i.test(message) ? "transaction_execution_timeout" : /Unable to start a transaction|acquisition.*timeout/i.test(message) ? "transaction_start_timeout" : "transaction_closed_or_unknown";
  return { code, reason };
}

export async function cleanupFixtureCartItems(pool, rows) {
  // CartItem has no dependent models in the reviewed schema. Keep all parent
  // rows: deleting users/carts/variants could cascade into untracked records.
  // One transaction: a failure retains every remaining fixture, never a partial
  // cleanup. Validate all identities before issuing the first statement.
  for (const row of rows) for (const key of ["id", "cartId", "variantId"]) {
    assert.match(row[key] ?? "", /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  }
  if (!rows.length) return;
  const client = await pool.connect();
  let discard;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '15s'");
    // One bounded statement, using only exact identities returned by this run.
    // No Prisma interactive-transaction acquisition/execution timer is involved.
    await client.query(`DELETE FROM public."CartItem" AS item
      USING jsonb_to_recordset($1::jsonb) AS fixture(id uuid, "cartId" uuid, "variantId" uuid)
      WHERE item.id=fixture.id AND item."cartId"=fixture."cartId" AND item."variantId"=fixture."variantId"`, [JSON.stringify(rows)]);
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { discard = new Error("TEST_CLEANUP_CONNECTION_UNUSABLE"); }
    throw error;
  } finally { client.release(discard); }
}

export async function finishConcurrent(work) {
  const results = await Promise.allSettled(work);
  const failed = results.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
  return results.map(result => result.value);
}

export async function warmTestPool(pool, count) {
  assert(Number.isSafeInteger(count) && count > 0 && count <= testPoolOptions.max);
  const held = [];
  try {
    // Acquire in small waves so eight expensive TLS/schema preflights do not
    // compete at once. Keep previous connections checked out: each subsequent
    // acquire must create and verify another physical connection. Nothing is
    // exposed to Prisma or fixture-writing code until all eight have passed.
    for (let offset = 0; offset < count; offset += 2) {
      const wave = await Promise.allSettled(
        Array.from({ length: Math.min(2, count - offset) }, () => pool.connect())
      );
      for (const result of wave) if (result.status === "fulfilled") held.push(result.value);
      const failed = wave.find(result => result.status === "rejected");
      if (failed) throw failed.reason;
    }
  } finally {
    for (const client of held) client.release();
  }
}
