import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { assertCatalog, seedCategories, seedProducts } from "../prisma/catalog";

export const DEMO_UNITS = 20;
export const DEMO_HOST = "ep-fragrant-fog-azovl3lv.c-3.ap-southeast-1.aws.neon.tech";

export function assertDemoTarget(connectionString: string, database: string) {
  const target = new URL(connectionString);
  assert.equal(target.hostname, DEMO_HOST);
  assert.equal(database, "commercehub_test");
  assert.equal(decodeURIComponent(target.pathname.slice(1)), database);
  assert.equal(decodeURIComponent(target.username), "commercehub_sql_runner_restricted");
  assert(["postgres:", "postgresql:"].includes(target.protocol));
  assert(!target.port || target.port === "5432");
  assert(target.password && !target.hash);
  assert.equal(target.searchParams.get("sslmode"), "verify-full");
  for (const key of target.searchParams.keys()) {
    assert(["sslmode", "channel_binding", "connect_timeout"].includes(key));
    assert.equal(target.searchParams.getAll(key).length, 1);
  }
  assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, "0");
}

type Row = Record<string, unknown> & { id: string };
export type CatalogStore = {
  find(table: string, where: Record<string, unknown>): Promise<Row | undefined>;
  insert(table: string, data: Record<string, unknown>): Promise<Row>;
};

// The inventory primary key is a durable, versioned allocation receipt. It is
// written atomically with the NEW variant and its initial stock, never adopted
// onto an existing row. Binding the full price manifest detects later drift.
export function allocationId(variantId: string, expected: unknown) {
  const hex = createHash("sha256").update(JSON.stringify(["commercehub-inr-demo-v1", DEMO_UNITS, variantId, expected])).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function provisionCatalog(store: CatalogStore, write: boolean) {
  assertCatalog();
  const counts = { created: 0, allocated: 0, retained: 0, planned: 0 };
  async function ensure(table: string, where: Record<string, unknown>, expected: Record<string, unknown>) {
    const existing = await store.find(table, where);
    if (existing) {
      for (const [key, value] of Object.entries(expected)) assert.deepEqual(existing[key], value, `DEMO_CATALOG_CONFLICT:${table}:${key}`);
      return { row: existing, fresh: false };
    }
    counts.planned++;
    const data = { id: randomUUID(), ...expected };
    if (write) { counts.created++; return { row: await store.insert(table, data), fresh: true }; }
    return { row: data, fresh: true };
  }
  const categoryIds = new Map<string, string>();
  for (const c of seedCategories) {
    const { row } = await ensure("Category", { slug: c.slug }, { slug: c.slug, name: c.name, description: c.description });
    categoryIds.set(c.slug, row.id);
  }
  for (const p of seedProducts) {
    const { row: product } = await ensure("Product", { slug: p.slug }, {
      slug: p.slug, name: p.name, description: p.description, brand: p.brand,
      categoryId: categoryIds.get(p.categorySlug), status: "ACTIVE",
    });
    await ensure("ProductImage", { productId: product.id, position: 0 }, {
      productId: product.id, position: 0, url: p.image, altText: p.imageAlt,
    });
    const { row: variant, fresh } = await ensure("ProductVariant", { sku: p.sku }, {
      productId: product.id, sku: p.sku, name: "Default", priceMinor: p.priceMinor,
      compareAtPriceMinor: p.compareAtPriceMinor, currency: "INR", isActive: true,
    });
    const inventory = await store.find("Inventory", { variantId: variant.id });
    const id = allocationId(variant.id, p);
    if (!fresh) {
      assert(inventory && inventory.id === id, "DEMO_ALLOCATION_AMBIGUOUS: existing variant has no matching allocation receipt");
      assert(Number.isInteger(inventory.quantity) && Number(inventory.quantity) >= 0 && Number(inventory.quantity) <= DEMO_UNITS, "DEMO_ALLOCATION_CONFLICT");
      counts.retained++;
    } else {
      assert(!inventory, "DEMO_ALLOCATION_CONFLICT");
      if (write) await store.insert("Inventory", { id, variantId: variant.id, quantity: DEMO_UNITS });
      counts.allocated++;
    }
  }
  return counts;
}

// Identifiers come only from the reviewed allowlist; every value is bound.
export function sqlCatalogStore(query: (sql: string, values: unknown[]) => Promise<{ rows: Row[] }>, write: boolean): CatalogStore {
  const fields: Record<string, string[]> = {
    Category: ["id", "slug", "name", "description"],
    Product: ["id", "slug", "name", "description", "brand", "categoryId", "status"],
    ProductImage: ["id", "productId", "position", "url", "altText"],
    ProductVariant: ["id", "productId", "sku", "name", "priceMinor", "compareAtPriceMinor", "currency", "isActive"],
    Inventory: ["id", "variantId", "quantity"],
  };
  function keys(table: string, data: Record<string, unknown>) {
    assert(Object.hasOwn(fields, table));
    const names = Object.keys(data);
    assert(names.length && names.every(k => fields[table].includes(k)));
    return names;
  }
  return {
    async find(table, where) {
      const names = keys(table, where);
      return (await query(`SELECT * FROM public."${table}" WHERE ${names.map((k, i) => `"${k}"=$${i + 1}`).join(" AND ")}${write ? " FOR UPDATE" : ""}`, Object.values(where))).rows[0];
    },
    async insert(table, data) {
      assert(write, "DEMO_READ_ONLY");
      const names = keys(table, data);
      return (await query(`INSERT INTO public."${table}" (${names.map(k => `"${k}"`).join(",")},"updatedAt") VALUES (${names.map((_, i) => `$${i + 1}`).join(",")},now()) RETURNING *`, Object.values(data))).rows[0];
    },
  };
}

export async function catalogTransaction(
  query: (sql: string) => Promise<unknown>, write: boolean, work: () => Promise<unknown>,
) {
  try {
    await query(write ? "BEGIN" : "BEGIN READ ONLY");
    await query("SET LOCAL search_path = pg_catalog, public");
    await query("SET LOCAL lock_timeout = '5s'");
    await query("SET LOCAL statement_timeout = '15s'");
    // Serialize these allocators; other writers remain protected by unique keys.
    if (write) await query("SELECT pg_advisory_xact_lock(674321, 2)");
    const result = await work();
    await query("COMMIT");
    return result;
  } catch (error) {
    try { await query("ROLLBACK"); }
    catch { throw new Error("DEMO_ROLLBACK_FAILED", { cause: error }); }
    throw error;
  }
}
