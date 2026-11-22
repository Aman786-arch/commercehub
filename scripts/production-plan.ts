import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { assertCatalog, seedCategories, seedProducts } from "../prisma/catalog";
import { approvedPortfolioPrice } from "../src/lib/portfolio-catalog";
import { PRODUCTION_DATABASE, SCHEMA_ROLE } from "../src/lib/deployment-policy";

const literal = (v: unknown): string => v == null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`;
const insert = (table: string, data: Record<string, unknown>) => `INSERT INTO public."${table}" (${Object.keys(data).map(k => `"${k}"`).join(",")},"updatedAt") VALUES (${Object.values(data).map(literal).join(",")},now());`;
export const targetSqlGuard = `DO $$ BEGIN
  IF current_database() <> '${PRODUCTION_DATABASE}' OR current_user <> '${SCHEMA_ROLE}' OR session_user <> '${SCHEMA_ROLE}' OR current_schema() <> 'public' THEN
    RAISE EXCEPTION 'Production preparation target rejected';
  END IF;
END $$;`;

export function productionCatalogPlan() {
  assertCatalog();
  assert(seedProducts.every(approvedPortfolioPrice), "Reviewed portfolio prices differ from seed manifest");
  const sql = ["-- REVIEW ONLY. Explicit INR display prices; zero sellable inventory. No FX or updates.", "BEGIN;", "SET LOCAL search_path = public, pg_catalog;", targetSqlGuard,
    `DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM public."Category") OR EXISTS(SELECT 1 FROM public."Product") OR EXISTS(SELECT 1 FROM public."ProductVariant") OR EXISTS(SELECT 1 FROM public."Inventory") THEN
        RAISE EXCEPTION 'Production catalog must be empty; never adopt or overwrite existing records';
      END IF;
    END $$;`];
  const categories = new Map<string, string>();
  for (const c of seedCategories) {
    const id = randomUUID(); categories.set(c.slug, id);
    sql.push(insert("Category", { id, slug: c.slug, name: c.name, description: c.description }));
  }
  for (const p of seedProducts) {
    const id = randomUUID(), variantId = randomUUID();
    sql.push(insert("Product", { id, slug: p.slug, name: p.name, description: p.description, brand: p.brand, status: "ACTIVE", categoryId: categories.get(p.categorySlug) }));
    sql.push(insert("ProductImage", { id: randomUUID(), productId: id, position: 0, url: p.image, altText: p.imageAlt }));
    sql.push(insert("ProductVariant", { id: variantId, productId: id, sku: p.sku, name: "Default", priceMinor: p.priceMinor, compareAtPriceMinor: p.compareAtPriceMinor, currency: "INR", isActive: "true" }));
    sql.push(insert("Inventory", { id: randomUUID(), variantId, quantity: 0 }));
  }
  return sql.concat("COMMIT;", "").join("\n");
}

export function runtimeGrantsPlan(tables: string[]) {
  assert.equal(tables.length, 17);
  assert(tables.every(t => /^[A-Za-z]+$/.test(t)));
  const quoted = tables.map(t => `public."${t}"`).join(",");
  return `-- REVIEW ONLY. Apply as schema owner on NEW production database after schema validation.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
${targetSqlGuard}
GRANT CONNECT ON DATABASE commercehub_production TO commercehub_app_runtime;
REVOKE CREATE ON DATABASE commercehub_production FROM PUBLIC, commercehub_app_runtime;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM commercehub_app_runtime;
GRANT USAGE ON SCHEMA public TO commercehub_app_runtime;
REVOKE ALL ON ${quoted} FROM commercehub_app_runtime;
GRANT SELECT ON ${quoted} TO commercehub_app_runtime;
GRANT INSERT, UPDATE, DELETE ON public."User",public."Session",public."Account",public."Verification",public."AuthThrottle",public."Cart",public."CartItem",public."CartMerge",public."Address" TO commercehub_app_runtime;
GRANT UPDATE ON public."Order" TO commercehub_app_runtime;
COMMIT;
-- No catalog/inventory/payment writes, no order inserts, no ownership or migration-history grants.
`;
}
