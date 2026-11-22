import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { approvedProductionPlan, authorizeProductionOperation, verifyEmptyProduction, verifyProductionCatalog } from "./production-operations";
import { seedProducts } from "../prisma/catalog";
import { productionCatalogPlan, runtimeGrantsPlan } from "./production-plan";
import { reviewedTestMigrations } from "./checkout-test-config.mjs";
import { schemaManifest } from "./checkout-test-schema.mjs";

const host = "ep-offline-production.c-3.ap-southeast-1.aws.neon.tech";
const env: NodeJS.ProcessEnv = {
  NODE_ENV: "production", COMMERCEHUB_SCHEMA_DATABASE_URL: `postgresql://commercehub_schema_owner:synthetic@${host}/commercehub_production?sslmode=verify-full`,
  COMMERCEHUB_PRODUCTION_DATABASE_HOST: host, COMMERCEHUB_SCHEMA_PREPARATION: "empty-production-v1",
  COMMERCEHUB_PAYMENTS_ENABLED: "false", NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "false", COMMERCEHUB_CATALOG_APPROVAL: "inr-portfolio-v1",
};
const sha = (sql: string) => `--sha256=${createHash("sha256").update(sql).digest("hex")}`;

test("manual initialization needs exact pinned-host approval and schema-only environment", () => {
  const args = ["--initialize", `--confirm-host=${host}`];
  assert.equal(authorizeProductionOperation(args, env).mode, "--initialize");
  const patches: Partial<NodeJS.ProcessEnv>[] = [
    { VERCEL: "1" }, { NODE_ENV: "development" }, { DATABASE_URL: "forbidden" }, { DIRECT_URL: "forbidden" },
    { COMMERCEHUB_SCHEMA_PREPARATION: undefined }, { COMMERCEHUB_PAYMENTS_ENABLED: "true" },
    { NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "true" }, { COMMERCEHUB_CATALOG_APPROVAL: "unapproved" },
    { RAZORPAY_KEY_SECRET: "forbidden" }, { PGHOST: host },
    { COMMERCEHUB_SCHEMA_DATABASE_URL: env.COMMERCEHUB_SCHEMA_DATABASE_URL!.replace("commercehub_production", "commercehub_test") },
  ];
  for (const patch of patches) assert.throws(() => authorizeProductionOperation(args, { ...env, ...patch }));
  for (const args of [["--initialize"], ["--initialize", "--confirm-host=wrong"], ["--initialize", `--confirm-host=${host}`, "extra"], ["--apply-catalog"], ["--apply-grants", "--sha256=bad"]]) {
    assert.throws(() => authorizeProductionOperation(args, env));
  }
});

test("catalog execution accepts reviewed current bytes and rejects price/stock/SQL changes even with a matching hash", async () => {
  const tables = schemaManifest(await reviewedTestMigrations()).tables.map((t: { name: string }) => t.name);
  const sql = productionCatalogPlan();
  assert.equal(approvedProductionPlan("--apply-catalog", sql, sha(sql), tables), sql);
  assert.throws(() => approvedProductionPlan("--apply-catalog", sql, "--sha256=" + "0".repeat(64), tables));
  for (const changed of [sql.replace(/,0,now\(\)\);/, ",1,now());"), sql.replace("'INR'", "'USD'"), sql + '\nDELETE FROM public."User";']) {
    assert.notEqual(changed, sql);
    assert.throws(() => approvedProductionPlan("--apply-catalog", changed, sha(changed), tables));
  }
  const grants = runtimeGrantsPlan(tables);
  assert.equal(approvedProductionPlan("--apply-grants", grants, sha(grants), tables), grants);
  const broad = grants + '\nGRANT INSERT ON public."Order" TO commercehub_app_runtime;';
  assert.throws(() => approvedProductionPlan("--apply-grants", broad, sha(broad), tables));
});

test("empty-target verification issues SELECT only and stops on existing objects/history", async () => {
  const queries: string[] = [];
  const client = { async query(sql: string) { queries.push(sql); return { rowCount: 0 }; } };
  await verifyEmptyProduction(client);
  assert.equal(queries.length, 1);
  assert(queries.every(sql => sql.startsWith("SELECT") && !/DROP|TRUNCATE|DELETE|INSERT|UPDATE/.test(sql)));
  await assert.rejects(verifyEmptyProduction({ async query() { return { rowCount: 1 }; } }));
});

test("read-only persisted catalog check refuses nonzero inventory, USD, missing rows and changed prices", async () => {
  const rows = seedProducts.map(p => ({ ...p, currency: "INR", quantity: 0, status: "ACTIVE", isActive: true }));
  const client = (result: typeof rows) => ({ async query(sql: string) { assert(sql.startsWith("SELECT")); return { rows: result }; } });
  await verifyProductionCatalog(client(rows));
  for (const bad of [rows.slice(1), rows.map((r, i) => i ? r : { ...r, quantity: 1 }), rows.map((r, i) => i ? r : { ...r, currency: "USD" }), rows.map((r, i) => i ? r : { ...r, priceMinor: 1 })]) {
    await assert.rejects(verifyProductionCatalog(client(bad)));
  }
});
