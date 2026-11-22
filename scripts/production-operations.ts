// Manual operator helpers only. Never imported by the application or build hooks.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { productionTarget } from "../src/lib/deployment-policy";
import { productionCatalogPlan, runtimeGrantsPlan } from "./production-plan";
import { approvedPortfolioPrice, portfolioPrices } from "../src/lib/portfolio-catalog";

export const mutationModes = ["--initialize", "--apply-catalog", "--apply-grants"];

export function authorizeProductionOperation(args: string[], env: NodeJS.ProcessEnv) {
  const [mode, approval] = args;
  assert(mutationModes.includes(mode) && args.length === 2, "Explicit operation and approval required");
  assert.equal(env.NODE_ENV, "production");
  assert.notEqual(env.VERCEL, "1", "Production setup is forbidden on Vercel");
  assert(!env.DATABASE_URL && !env.DIRECT_URL && !env.PRISMA_DATABASE_URL, "Only the schema-owner URL may be present");
  assert.equal(env.COMMERCEHUB_SCHEMA_PREPARATION, "empty-production-v1");
  assert.equal(env.COMMERCEHUB_PAYMENTS_ENABLED, "false");
  assert.equal(env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED, "false");
  assert.equal(env.COMMERCEHUB_CATALOG_APPROVAL, "inr-portfolio-v1");
  assert(!Object.keys(env).some(k => /^(?:NEXT_PUBLIC_)?RAZORPAY_/i.test(k) && env[k]));
  const target = productionTarget(env, "schema");
  if (mode === "--initialize") assert.equal(approval, `--confirm-host=${target.hostname}`);
  else assert.match(approval, /^--sha256=[a-f0-9]{64}$/);
  return { mode, approval };
}

export function approvedProductionPlan(mode: string, sql: string, approval: string, tables: string[]) {
  assert(mode === "--apply-catalog" || mode === "--apply-grants");
  assert.equal(approval, `--sha256=${createHash("sha256").update(sql).digest("hex")}`, "Reviewed plan fingerprint mismatch");
  // Only locally generated, current plans are executable. UUIDs vary per plan;
  // all other bytes (including approved INR prices, stock and grants) must agree.
  const normalize = (value: string) => value.replace(/\r\n/g, "\n").replace(/'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'/g, "'PLAN_UUID'");
  const expected = mode === "--apply-catalog" ? productionCatalogPlan() : runtimeGrantsPlan(tables);
  assert.equal(normalize(sql), normalize(expected), "Plan differs from the current reviewed generator");
  return sql;
}

export async function verifyEmptyProduction(client: { query(sql: string): Promise<{ rowCount: number | null }> }) {
  const result = await client.query(`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
    UNION ALL SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND t.typtype IN ('e','d')
    UNION ALL SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' LIMIT 1`);
  assert.equal(result.rowCount, 0, "Only a completely empty production database may be initialized");
}

export async function verifyProductionCatalog(client: { query(sql: string): Promise<{ rows: Array<{ sku: string; currency: string; priceMinor: number; compareAtPriceMinor: number | null; quantity: number; status: string; isActive: boolean }> }> }) {
  const { rows } = await client.query(`SELECT v.sku, v.currency, v."priceMinor", v."compareAtPriceMinor", v."isActive", p.status,
    COALESCE(i.quantity,-1) AS quantity FROM public."ProductVariant" v
    JOIN public."Product" p ON p.id=v."productId" LEFT JOIN public."Inventory" i ON i."variantId"=v.id`);
  assert.equal(rows.length, Object.keys(portfolioPrices).length, "Expected the eight approved INR variants");
  assert.equal(new Set(rows.map(row => row.sku)).size, rows.length);
  assert(rows.every(row => approvedPortfolioPrice(row) && row.quantity === 0 && row.status === "ACTIVE" && row.isActive), "Catalog must have exact approved INR prices and zero persisted inventory");
}

export async function runPrismaDeploy() {
  // Prisma 7 alone writes genuine execution history. No direct SQL bootstrap,
  // resolve/baseline, retries, fallback URL or migration repair is performed.
  // Suppress child output: driver errors may contain private connection details.
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("../node_modules/prisma/build/index.js", import.meta.url)), "migrate", "deploy"], {
      cwd: fileURLToPath(new URL("../", import.meta.url)), env: process.env, windowsHide: true, stdio: "ignore",
    });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error("Initialization stopped; inspect migration state before any further action")));
  });
}
