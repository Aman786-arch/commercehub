import test from "node:test";
import assert from "node:assert/strict";
import { mapCatalog, loadCatalog, type CatalogRows } from "./catalog-mapper";
import { bagTotals, filterProducts, formatPrice, selectVariant, stockMessage } from "./catalog";

function fixture(): CatalogRows {
  return {
    categories: [{ id: "category-uuid", slug: "home-living", name: "Home & Living", description: "For your space" }],
    products: [{ id: "product-uuid", slug: "studio-headphones", name: "Studio Headphones", description: "Everyday audio",
      brand: "FORM", categoryId: "category-uuid", status: "ACTIVE", createdAt: new Date("2026-10-01T00:00:00Z") }],
    images: [{ id: "image-later", productId: "product-uuid", url: "/images/lamp.jpg", altText: "Second", position: 1 },
      { id: "image-first", productId: "product-uuid", url: "/images/headphones.jpg", altText: "Headphones", position: 0 }],
    variants: [{ id: "variant-uuid", productId: "product-uuid", sku: "CH-AUDIO-01-DEFAULT", name: "Default",
      priceMinor: 12900, compareAtPriceMinor: 15900, currency: "INR", isActive: true }],
    inventory: [{ variantId: "variant-uuid", quantity: 10 }],
  };
}

test("mapping preserves database IDs, slugs, ordered images, currency, integer prices and stock", () => {
  const catalog = mapCatalog(fixture());
  assert.equal(catalog.status, "ready");
  assert.equal(catalog.categories[0].id, "category-uuid");
  const [product] = catalog.products;
  assert.equal(product.id, "product-uuid");
  assert.equal(product.slug, "studio-headphones");
  assert.equal(product.variantId, "variant-uuid");
  assert.equal(product.category, "category-uuid");
  assert.equal(product.image, "/images/headphones.jpg");
  assert.deepEqual(product.images.map((image) => image.position), [0, 1]);
  assert.equal(product.imageAlt, "Headphones");
  assert.equal(product.currency, "INR");
  assert.equal(product.priceMinor, 12900);
  assert.equal(product.originalPriceMinor, 15900);
  assert.equal(product.stock, 10);
  assert.equal(product.createdAt, "2026-10-01T00:00:00.000Z");
  assert.equal(product.badge, "On sale");
  assert.deepEqual(JSON.parse(JSON.stringify(catalog)), catalog);
});

test("drafts, archived products, inactive variants, and unpriced products stay private", () => {
  for (const status of ["DRAFT", "ARCHIVED"]) {
    const rows = fixture(); rows.products[0].status = status;
    assert.deepEqual(mapCatalog(rows), { status: "empty", products: [], categories: [] });
  }
  const rows = fixture(); rows.variants[0].isActive = false;
  assert.equal(mapCatalog(rows).products.length, 0);
  rows.variants = [];
  assert.equal(mapCatalog(rows).products.length, 0);
});

test("missing stock is unavailable; missing/unsupported images use an explicit placeholder", () => {
  const rows = fixture(); rows.inventory = []; rows.images = [];
  const [product] = mapCatalog(rows).products;
  assert.equal(product.stock, 0);
  assert.equal(product.image, "/images/product-placeholder.svg");
  rows.images = [{ id: "external", productId: "product-uuid", url: "https://unconfigured.example/image.jpg", altText: "External", position: 0 }];
  assert.equal(mapCatalog(rows).products[0].image, "/images/product-placeholder.svg");
});

test("available active variants are selected deterministically and can be switched", () => {
  const rows = fixture(); rows.inventory[0].quantity = 0;
  rows.variants.push({ ...rows.variants[0], id: "another-uuid", sku: "CH-AUDIO-01-BLACK", name: "Black", priceMinor: 9900 });
  rows.inventory.push({ variantId: "another-uuid", quantity: 3 });
  const [product] = mapCatalog(rows).products;
  assert.equal(product.variantId, "another-uuid");
  const switched = selectVariant(product, "variant-uuid");
  assert.equal(switched.priceMinor, 12900);
  assert.equal(switched.stock, 0);
  assert.equal(selectVariant(product, "unknown"), product);
});

test("connection/query failures are sanitized and never return fixture products", async () => {
  const failed = await loadCatalog(async () => { throw new Error("postgresql://secret:password@private/catalog"); });
  assert.deepEqual(failed, { status: "unavailable", categories: [], products: [] });
  assert(!JSON.stringify(failed).includes("password"));
  const empty: CatalogRows = { categories: [], products: [], images: [], variants: [], inventory: [] };
  assert.deepEqual(await loadCatalog(async () => empty), { status: "empty", categories: [], products: [] });
});

test("invalid amounts or inventory produce a graceful unavailable state", async () => {
  for (const invalid of [-1, 1.5, NaN]) {
    const rows = fixture(); rows.variants[0].priceMinor = invalid;
    assert.equal((await loadCatalog(async () => rows)).status, "unavailable");
  }
  const rows = fixture(); rows.inventory[0].quantity = -1;
  assert.equal((await loadCatalog(async () => rows)).status, "unavailable");
});

test("search, real category IDs, saved product IDs and empty results work together", () => {
  const catalog = mapCatalog(fixture());
  for (const query of [" headphones ", "FORM", "Home & Living", "Everyday audio"]) {
    assert.equal(filterProducts(catalog, { query }).length, 1);
  }
  assert.equal(filterProducts(catalog, { category: "category-uuid" }).length, 1);
  assert.equal(filterProducts(catalog, { category: "home" }).length, 0);
  assert.equal(filterProducts(catalog, { savedOnly: true, saved: ["product-uuid"] }).length, 1);
  assert.equal(filterProducts(catalog, { savedOnly: true }).length, 0);
  assert.equal(filterProducts(catalog, { query: "not in the catalog" }).length, 0);
});

test("price and creation-date sorts use stored values without mutating the catalog", () => {
  const catalog = mapCatalog(fixture());
  const original = catalog.products[0];
  catalog.products.push({ ...original, id: "newer", slug: "newer", priceMinor: 100,
    createdAt: "2026-11-01T00:00:00.000Z" });
  assert.equal(filterProducts(catalog, { sort: "price-low" })[0].id, "newer");
  assert.equal(filterProducts(catalog, { sort: "price-high" })[0].id, "product-uuid");
  assert.equal(filterProducts(catalog, { sort: "newest" })[0].id, "newer");
  assert.equal(catalog.products[0], original);
});

test("prices respect USD, INR, zero-decimal and three-decimal currencies", () => {
  assert.equal(formatPrice(12900, "USD"), "$129");
  assert.equal(formatPrice(12901, "USD"), "$129.01");
  assert.equal(formatPrice(129900, "INR"), "₹1,299");
  assert.equal(formatPrice(129901, "INR"), "₹1,299.01");
  assert.equal(formatPrice(10000000, "INR"), "₹1,00,000");
  assert.equal(formatPrice(12900, "JPY"), "¥12,900");
  assert.match(formatPrice(1234, "KWD"), /1\.234/);
});

test("session bag totals exclude legacy USD prices without converting them", () => {
  const [product] = mapCatalog(fixture()).products;
  assert.deepEqual(bagTotals([{ product, quantity: 2 }, { product: { ...product, currency: "USD", priceMinor: 99900 }, quantity: 1 }]), [
    { currency: "INR", minor: 25800 },
  ]);
});

test("public catalog hides legacy USD variants without rewriting their monetary values", () => {
  const rows = fixture();
  rows.variants[0].currency = "USD";
  const original = structuredClone(rows);
  assert.equal(mapCatalog(rows).status, "empty");
  assert.deepEqual(rows, original);
  rows.variants.push({ ...rows.variants[0], id: "new-inr", sku: "INR-V1", currency: "INR", priceMinor: 299900, compareAtPriceMinor: null });
  assert.equal(mapCatalog(rows).products[0].variantId, "new-inr");
  assert.equal(mapCatalog(rows).products[0].priceMinor, 299900);
  assert.equal(rows.variants[0].priceMinor, 12900);
});

test("managed catalog publication requires exact audited INR variant values and preserves portfolio stock masking", () => {
  const previous = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: "production" });
  try {
    const rows = fixture();
    assert.equal(mapCatalog(rows).status, "empty");
    rows.managedVariants = structuredClone(rows.variants);
    assert.equal(mapCatalog(rows).products[0].priceMinor, 12900);
    assert.equal(mapCatalog(rows).products[0].stock, 0);
    const product = mapCatalog(rows).products[0];
    assert.equal(product.purchaseDisabled, true);
    assert.equal(stockMessage(product), "In stock · Purchases disabled");
    assert.equal(rows.inventory[0].quantity, 10);
    rows.variants.push({ ...rows.variants[0], id: "empty-variant", sku: "EMPTY" });
    rows.managedVariants = structuredClone(rows.variants);
    const switched = selectVariant(mapCatalog(rows).products[0], "empty-variant");
    assert.equal(stockMessage(switched), "Out of stock · Purchases disabled");
    assert.equal(switched.stock, 0);
    rows.variants.pop(); rows.managedVariants = structuredClone(rows.variants);
    rows.variants[0].priceMinor = 12901;
    assert.equal(mapCatalog(rows).status, "empty");
    rows.variants[0].priceMinor = 12900;
    rows.variants[0].currency = "USD";
    assert.equal(mapCatalog(rows).status, "empty");
  } finally { if (previous === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV; else Object.assign(process.env, { NODE_ENV: previous }); }
});
