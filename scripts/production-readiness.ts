// Explicit commands only. Read-only by default; mutations require separate approvals.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { reviewedTestMigrations } from "./checkout-test-config.mjs";
import { schemaManifest, verifyMigratedSchema } from "./checkout-test-schema.mjs";
import { assertPortfolioEnvironment, assertVercelEnvironment, productionTarget } from "../src/lib/deployment-policy";
import { verifyProductionConnection, type GuardConnection } from "../src/lib/production-database";
import { authEnvironment } from "../src/lib/auth/policy";
import { createVerificationEmailTransport } from "../src/lib/auth/email";
import { productionCatalogPlan, runtimeGrantsPlan } from "./production-plan";
import { approvedProductionPlan, authorizeProductionOperation, mutationModes, runPrismaDeploy, verifyEmptyProduction, verifyProductionCatalog } from "./production-operations";

async function main() {
  const mode = process.argv[2] ?? "--check-config";
  const mutation = mutationModes.includes(mode);
  const operation = mutation ? authorizeProductionOperation(process.argv.slice(2), process.env) : null;
  assert(mutation || (process.argv.length <= 3 && ["--check-config", "--plan", "--preflight-empty", "--preflight-schema", "--preflight-runtime"].includes(mode)));
  const reviewed = await reviewedTestMigrations();
  if (mode === "--plan") {
    assert.notEqual(process.env.VERCEL, "1");
    const directory = new URL("../.local/production-review/", import.meta.url);
    await mkdir(directory, { recursive: true });
    await writeFile(new URL("catalog.sql", directory), productionCatalogPlan(), { flag: "wx" });
    await writeFile(new URL("runtime-grants.sql", directory), runtimeGrantsPlan(schemaManifest(reviewed).tables.map(t => t.name)), { flag: "wx" });
    console.log("PASS: wrote review-only zero-stock INR catalog and runtime grants plans to .local/production-review; no connection made. Existing plans are never overwritten.");
    return;
  }
  const runtime = mode === "--check-config" || mode === "--preflight-runtime";
  const purpose = runtime ? "runtime" : "schema";
  let plan: string | undefined;
  if (mutation && mode !== "--initialize") {
    const name = mode === "--apply-catalog" ? "catalog.sql" : "runtime-grants.sql";
    plan = approvedProductionPlan(mode, await readFile(new URL(`../.local/production-review/${name}`, import.meta.url), "utf8"), operation!.approval, schemaManifest(reviewed).tables.map(t => t.name));
  }
  const target = runtime ? (process.env.VERCEL === "1" ? assertVercelEnvironment(process.env) : assertPortfolioEnvironment(process.env)) : productionTarget(process.env, purpose);
  if (runtime) {
    authEnvironment({ ...process.env, NODE_ENV: "production" });
    createVerificationEmailTransport({ ...process.env, NODE_ENV: "production" });
  } else {
    assert.notEqual(process.env.VERCEL, "1", "Schema credentials must never be installed on Vercel");
    assert(!process.env.DATABASE_URL, "Unset runtime URL during schema preparation");
  }
  if (mode === "--check-config") {
    console.log("PASS: production target, flags, INR approval, authentication and SMTP configuration; five migration fingerprints match. No connection made.");
    return;
  }
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: target.connectionString, connectionTimeoutMillis: 15000 });
  try {
    await client.connect();
    await verifyProductionConnection(client as unknown as GuardConnection, process.env, purpose);
    await client.query("BEGIN READ ONLY");
    if (mode === "--preflight-empty" || mode === "--initialize") {
      await verifyEmptyProduction(client);
    } else if (mode === "--preflight-schema" || mutation) {
      const history = await client.query("SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present");
      assert.equal(history.rows[0].present, true, "Production initialization must have genuine Prisma execution history; do not fabricate or baseline it");
      await verifyMigratedSchema(client, reviewed, (_label: string, passed: boolean) => assert(passed, "Production schema mismatch"));
    } else {
      // Read actual table privileges without creating auth/session/cart fixtures.
      for (const table of schemaManifest(reviewed).tables) {
        const result = await client.query("SELECT has_table_privilege(current_user,$1,'SELECT') AS allowed", [`public."${table.name}"`]);
        assert.equal(result.rows[0].allowed, true);
      }
      const readonly = await client.query(`SELECT bool_or(has_table_privilege(current_user,t,p)) AS writable FROM
        unnest(ARRAY['public."Category"','public."Product"','public."ProductImage"','public."ProductVariant"','public."Inventory"','public."PaymentAttempt"','public."OrderItem"']) AS t
        CROSS JOIN unnest(ARRAY['INSERT','UPDATE','DELETE']) AS p`);
      assert.equal(readonly.rows[0].writable, false);
      const writes = await client.query(`SELECT bool_and(has_table_privilege(current_user,t,p)) AS allowed FROM
        unnest(ARRAY['public."User"','public."Session"','public."Account"','public."Verification"','public."AuthThrottle"','public."Cart"','public."CartItem"','public."CartMerge"','public."Address"']) AS t
        CROSS JOIN unnest(ARRAY['INSERT','UPDATE','DELETE']) AS p`);
      assert.equal(writes.rows[0].allowed, true);
      const orders = await client.query(`SELECT has_table_privilege(current_user,'public."Order"','UPDATE') AND NOT has_table_privilege(current_user,'public."Order"','INSERT') AS allowed`);
      assert.equal(orders.rows[0].allowed, true);
      await verifyProductionCatalog(client);
    }
    await client.query("COMMIT");
    if (mode === "--initialize") {
      // Exclusively reserve this new database during operator preparation.
      // Prisma opens its own verify-full connection to the same pinned URL.
      await runPrismaDeploy();
      await client.query("BEGIN READ ONLY");
      assert.equal((await client.query("SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present")).rows[0].present, true, "Genuine Prisma execution history required");
      await verifyMigratedSchema(client, reviewed, (_label: string, passed: boolean) => assert(passed, "Production initialization mismatch"));
      await client.query("COMMIT");
      console.log("PASS: authorized Prisma initialization completed; genuine five-migration history and schema verified.");
    } else if (plan) {
      // This is the same physically verified TLS connection; plans own their
      // BEGIN/COMMIT. A failed multi-statement query is rolled back below.
      await client.query(plan);
      console.log(`PASS: authorized ${mode === "--apply-catalog" ? "zero-stock INR catalog" : "runtime grants"} plan applied on the verified schema-owner connection.`);
    } else console.log("PASS: read-only production preflight. No migrations, catalog writes, test fixtures or payments executed.");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* Discard connection below. */ }
    throw error;
  } finally { await client.end(); }
}

// Importable plan helpers are separate; this file is an explicit CLI only.
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(() => {
  console.error("FAIL: production readiness check stopped; private connection/auth/email details suppressed. No automatic mutation or fallback.");
  process.exitCode = 1;
});
