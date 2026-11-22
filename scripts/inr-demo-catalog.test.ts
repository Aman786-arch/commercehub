import assert from "node:assert/strict";
import test from "node:test";
import { seedProducts } from "../prisma/catalog";
import { allocationId, assertDemoTarget, catalogTransaction, DEMO_HOST, provisionCatalog, sqlCatalogStore, type CatalogStore } from "./inr-demo-catalog";

function memory() {
  const tables: Record<string, (Record<string, unknown> & { id: string })[]> = {};
  const store: CatalogStore = {
    async find(table, where) { return tables[table]?.find(row => Object.entries(where).every(([k, v]) => row[k] === v)); },
    async insert(table, data) {
      const row = { ...data } as Record<string, unknown> & { id: string };
      (tables[table] ??= []).push(row);
      return row;
    },
  };
  return { tables, store };
}

test("reviewed INR prices allocate exactly 20 new synthetic units per variant", async () => {
  const { tables, store } = memory();
  const result = await provisionCatalog(store, true);
  assert.equal(result.allocated, 8);
  assert.equal(tables.Inventory.length, 8);
  for (const p of seedProducts) {
    const v = tables.ProductVariant.find(v => v.sku === p.sku)!;
    assert.equal(v.currency, "INR"); assert.equal(v.priceMinor, p.priceMinor);
    assert(Number.isInteger(v.priceMinor));
    const stock = tables.Inventory.find(i => i.variantId === v.id)!;
    assert.equal(stock.quantity, 20); assert.equal(stock.id, allocationId(v.id, p));
  }
});

test("rerun preserves sold-out and partly consumed stock without inserts or replenishment", async () => {
  const { tables, store } = memory();
  await provisionCatalog(store, true);
  tables.Inventory[0].quantity = 0; tables.Inventory[1].quantity = 13;
  const before = structuredClone(tables);
  const result = await provisionCatalog(store, true);
  assert.deepEqual(tables, before);
  assert.equal(result.created, 0); assert.equal(result.allocated, 0); assert.equal(result.retained, 8);
});

test("read-only planning performs no inserts", async () => {
  const { store, tables } = memory();
  store.insert = async () => { throw Error("WRITE_FORBIDDEN"); };
  const result = await provisionCatalog(store, false);
  assert.equal(result.allocated, 8); assert.equal(result.created, 0);
  assert.deepEqual(tables, {});
});

test("unmarked zero, positive, missing, and excessive inventory fail closed", async () => {
  for (const kind of ["zero", "positive", "missing", "excessive"]) {
    const { tables, store } = memory(); await provisionCatalog(store, true);
    if (kind === "missing") tables.Inventory.shift();
    else if (kind === "excessive") tables.Inventory[0].quantity = 21;
    else { tables.Inventory[0].id = "unmarked"; tables.Inventory[0].quantity = kind === "zero" ? 0 : 20; }
    const before = structuredClone(tables);
    await assert.rejects(provisionCatalog(store, true), /DEMO_ALLOCATION/);
    assert.deepEqual(tables, before);
  }
});

test("conflicting currency, paise price, product status and image are never overwritten", async () => {
  for (const [table, field, value] of [["ProductVariant", "currency", "USD"], ["ProductVariant", "priceMinor", 1], ["Product", "status", "ARCHIVED"], ["ProductImage", "url", "/unrelated"]] as const) {
    const { tables, store } = memory(); await provisionCatalog(store, true);
    tables[table][0][field] = value;
    const before = structuredClone(tables);
    await assert.rejects(provisionCatalog(store, true), /DEMO_CATALOG_CONFLICT/);
    assert.deepEqual(tables, before);
  }
});

test("unrelated historical USD rows are never adopted, changed or deleted", async () => {
  const { tables, store } = memory();
  tables.ProductVariant = [{ id: "legacy", sku: "CH-AUDIO-01-DEFAULT", currency: "USD", priceMinor: 12900 }];
  tables.Inventory = [{ id: "legacy-inventory", variantId: "legacy", quantity: 37 }];
  const before = structuredClone([tables.ProductVariant[0], tables.Inventory[0]]);
  await provisionCatalog(store, true); await provisionCatalog(store, true);
  assert.deepEqual([tables.ProductVariant[0], tables.Inventory[0]], before);
});

const url = `postgresql://commercehub_sql_runner_restricted:synthetic@${DEMO_HOST}:5432/commercehub_test?sslmode=verify-full`;
test("only exact reviewed endpoint, role, database and verified TLS are accepted", () => {
  assertDemoTarget(url, "commercehub_test");
  for (const mutate of [
    (u: URL) => { u.hostname = "other.neon.tech"; },
    (u: URL) => { u.hostname = DEMO_HOST.replace(".c-3.", "-pooler.c-3."); },
    (u: URL) => { u.username = "owner"; },
    (u: URL) => { u.pathname = "/commercehub_dev"; },
    (u: URL) => { u.searchParams.set("sslmode", "require"); },
    (u: URL) => { u.searchParams.set("options", "-c search_path=other"); },
    (u: URL) => { u.searchParams.append("sslmode", "verify-full"); },
    (u: URL) => { u.port = "5433"; },
  ]) { const u = new URL(url); mutate(u); assert.throws(() => assertDemoTarget(u.href, "commercehub_test")); }
  assert.throws(() => assertDemoTarget(url, "production"));
});

test("SQL adapter binds values, qualifies public schema and forbids writes in preflight", async () => {
  const calls: { sql: string; values: unknown[] }[] = [];
  const query = async (sql: string, values: unknown[]) => { calls.push({ sql, values }); return { rows: [{ id: "fixture" }] }; };
  const ro = sqlCatalogStore(query, false);
  await ro.find("ProductVariant", { sku: "quote' injection" });
  assert.match(calls[0].sql, /FROM public\."ProductVariant"/);
  assert(!calls[0].sql.includes("injection")); assert.deepEqual(calls[0].values, ["quote' injection"]);
  await assert.rejects(ro.insert("Inventory", { quantity: 20 }), /DEMO_READ_ONLY/);
  await assert.rejects(ro.find("Order", { id: "x" }));
  const rw = sqlCatalogStore(query, true);
  await rw.find("Inventory", { variantId: "fixture" }); assert.match(calls[1].sql, /FOR UPDATE$/);
  await rw.insert("Inventory", { id: "receipt", variantId: "fixture", quantity: 20 });
  assert.match(calls[2].sql, /^INSERT INTO public\."Inventory"/);
  assert.deepEqual(calls[2].values, ["receipt", "fixture", 20]);
  assert(calls.every(c => !/DELETE|UPDATE public|TRUNCATE|DROP/.test(c.sql)));
});

test("catalog transaction rolls back partial allocation on conflict and lost commit response", async () => {
  for (const loseCommit of [false, true]) {
    const calls: string[] = [];
    const { store, tables } = memory();
    const original = structuredClone(tables);
    const query = async (sql: string) => {
      calls.push(sql);
      if (sql === "COMMIT" && loseCommit) throw Error("CONNECTION_LOST");
      if (sql === "ROLLBACK") { for (const k of Object.keys(tables)) delete tables[k]; Object.assign(tables, original); }
    };
    await assert.rejects(catalogTransaction(query, true, async () => {
      await provisionCatalog(store, true);
      if (!loseCommit) throw Error("LATE_CONFLICT");
    }));
    assert.deepEqual(tables, original);
    assert.equal(calls.at(-1), "ROLLBACK");
    assert(calls.indexOf("SELECT pg_advisory_xact_lock(674321, 2)") > 0);
  }
});

test("read-only transaction does not take allocation lock; failed rollback is explicit", async () => {
  const calls: string[] = [];
  await catalogTransaction(async sql => { calls.push(sql); }, false, async () => "plan");
  assert.equal(calls[0], "BEGIN READ ONLY"); assert.equal(calls.at(-1), "COMMIT");
  assert(!calls.some(sql => sql.includes("advisory")));
  await assert.rejects(catalogTransaction(async sql => {
    if (sql === "ROLLBACK") throw Error("CONNECTION_LOST");
  }, true, async () => { throw Error("LATE_CONFLICT"); }), /DEMO_ROLLBACK_FAILED/);
});
