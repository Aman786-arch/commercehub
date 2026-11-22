import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { checkoutTestConfig, reviewedTestMigrations, checkoutTestContinuationPreflight } from "./checkout-test-config.mjs";
import { installTestNetworkGuard } from "./checkout-test-runtime.mjs";
import { assertDemoTarget, catalogTransaction, provisionCatalog, sqlCatalogStore } from "./inr-demo-catalog.ts";

async function main() {
  assert.notEqual(process.env.VERCEL, "1");
  assert.notEqual(process.env.NODE_ENV, "production");
  const mode = process.argv[2];
  assert.equal(process.argv.length, 3);
  assert(["--check-config", "--preflight", "--provision"].includes(mode));
  assert.equal(process.env.NODE_OPTIONS, "--conditions=react-server");
  assert.equal(process.env.COMMERCEHUB_PAYMENTS_ENABLED, "false");
  assert.equal(process.env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED, "false");
  for (const key of Object.keys(process.env)) assert(!/^(?:PG|DATABASE_URL$|DIRECT_URL$|PRISMA_DATABASE_URL$|(?:NEXT_PUBLIC_)?RAZORPAY_)/i.test(key));
  const config = await checkoutTestConfig();
  assert(config, "DEMO_CONFIG_REQUIRED");
  assertDemoTarget(config.connectionString, config.database);
  await reviewedTestMigrations();
  if (mode === "--check-config") {
    console.log("PASS: isolated demo target configuration and five reviewed migration fingerprints; no connection made.");
    return;
  }
  installTestNetworkGuard(new URL(config.connectionString).hostname);
  const version = JSON.parse(await readFile(new URL("../node_modules/pg/package.json", import.meta.url), "utf8")).version;
  const match = /^(\d+)\.(\d+)\./.exec(version);
  assert(match && (Number(match[1]) > 8 || (Number(match[1]) === 8 && Number(match[2]) >= 20)), "DEMO_REQUIRES_AWAITED_ONCONNECT");
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: config.connectionString, max: 1, connectionTimeoutMillis: 30_000,
    onConnect: async client => {
      await checkoutTestContinuationPreflight({ options: { connectionString: config.connectionString }, connect: async () => ({
        connection: client.connection, connectionParameters: client.connectionParameters,
        query: client.query.bind(client), release() {},
      }) }, config.database);
      const rules = await client.query(`SELECT count(*)::int AS count FROM pg_rewrite r JOIN pg_class c ON c.oid=r.ev_class
        WHERE c.relnamespace='public'::regnamespace AND c.relname IN ('Category','Product','ProductImage','ProductVariant','Inventory')`);
      assert.equal(rules.rows[0].count, 0, "DEMO_UNEXPECTED_CATALOG_RULES");
      const schemas = await client.query("SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname NOT IN ('public','information_schema')");
      assert.equal(schemas.rowCount, 0, "DEMO_UNEXPECTED_SCHEMA");
    },
  });
  pool.on("error", () => { console.error("FAIL: isolated demo connection lost; private details suppressed."); process.exitCode = 1; });
  try {
    const client = await pool.connect();
    let discard;
    try {
      const write = mode === "--provision";
      const result = await catalogTransaction(client.query.bind(client), write,
        () => provisionCatalog(sqlCatalogStore(client.query.bind(client), write), write));
      console.log(`PASS: ${write ? "atomic isolated INR demo provisioning" : "read-only target/schema/catalog preflight"}`, result);
    } catch (error) {
      if (error?.message === "DEMO_ROLLBACK_FAILED") discard = new Error("DEMO_ROLLBACK_FAILED");
      throw error;
    } finally { client.release(discard); }
  } finally { await pool.end(); }
}

main().catch(() => {
  console.error("FAIL: isolated INR demo safety/catalog/allocation check; no fallback, repair, overwrite or cleanup attempted. Private details suppressed. A lost commit response is resolved by rerunning preflight.");
  process.exitCode = 1;
});
