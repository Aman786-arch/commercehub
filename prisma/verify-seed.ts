import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { assertCatalog, seedCategories, seedProducts } from "./catalog";
import { assertDevelopmentDatabase, runDatabaseScript } from "./dev-database";

void runDatabaseScript(async (client) => {
  assertCatalog();
  const report = await client.$transaction(async (tx) => {
    // PostgreSQL itself rejects writes for the entire verification transaction.
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    await assertDevelopmentDatabase(tx);

    const totals = {
      categories: await tx.category.count(),
      products: await tx.product.count(),
      images: await tx.productImage.count(),
      variants: await tx.productVariant.count(),
      inventory: await tx.inventory.count(),
    };
    const categories = await tx.category.findMany({
      where: { slug: { in: seedCategories.map((category) => category.slug) } },
      orderBy: { slug: "asc" },
    });
    assert.equal(categories.length, 4);
    for (const expected of seedCategories) {
      const category = categories.find((item) => item.slug === expected.slug);
      assert(category);
      assert.equal(category.name, expected.name);
      assert.equal(category.description, expected.description);
    }

    const products = await tx.product.findMany({
      where: { slug: { in: seedProducts.map((product) => product.slug) } },
      orderBy: { slug: "asc" },
    });
    assert.equal(products.length, 8);
    // Keep queries sequential on this one read-only PostgreSQL connection.
    const productIds = products.map((product) => product.id);
    const images = await tx.productImage.findMany({
      where: { productId: { in: productIds } }, orderBy: { id: "asc" },
    });
    const allVariants = await tx.productVariant.findMany({
      where: { productId: { in: productIds } }, orderBy: { id: "asc" },
    });
    const inventories = await tx.inventory.findMany({
      where: { variantId: { in: allVariants.map((variant) => variant.id) } }, orderBy: { id: "asc" },
    });
    const prices = [];
    const seeded = { categories: categories.length, products: products.length, images: 0, variants: 0, inventory: 0 };
    for (const expected of seedProducts) {
      const product = products.find((item) => item.slug === expected.slug);
      assert(product);
      assert.equal(product.name, expected.name);
      assert.equal(product.description, expected.description);
      assert.equal(product.brand, expected.brand);
      const category = categories.find((item) => item.slug === expected.categorySlug);
      assert(category);
      assert.equal(product.categoryId, category.id);
      const image = images.filter((item) => item.productId === product.id && item.position === 0);
      assert.equal(image.length, 1);
      assert.equal(image[0].url, expected.image);
      assert.equal(image[0].altText, expected.imageAlt);
      seeded.images += image.length;
      const variants = allVariants.filter((item) => item.productId === product.id && item.sku === expected.sku);
      assert.equal(variants.length, 1);
      const variant = variants[0];
      assert.equal(variant.name, "Default");
      assert.equal(variant.currency, "INR");
      assert.equal(variant.priceMinor, expected.priceMinor);
      assert.equal(variant.compareAtPriceMinor, expected.compareAtPriceMinor);
      assert.equal(variant.productId, product.id);
      const inventory = inventories.filter((item) => item.variantId === variant.id);
      assert.equal(inventory.length, 1);
      assert(Number.isInteger(inventory[0].quantity) && inventory[0].quantity >= 0);
      seeded.variants += variants.length;
      seeded.inventory++;
      prices.push({ slug: expected.slug, sku: expected.sku, currency: variant.currency,
        priceMinor: variant.priceMinor, compareAtPriceMinor: variant.compareAtPriceMinor,
        quantity: inventory[0].quantity });
    }
    // Check all inventory in the development database, including unrelated records.
    assert.equal(await tx.inventory.count({ where: { quantity: { lt: 0 } } }), 0);
    const fingerprint = createHash("sha256").update(JSON.stringify({ categories, products, images, variants: allVariants, inventories, totals })).digest("hex");
    return { database: "commercehub_dev", totals, seeded, fingerprint, prices };
  }, { isolationLevel: "RepeatableRead", timeout: 30_000, maxWait: 10_000 });
  console.log("PASS: Read-only catalog verification, relationships, INR prices, and nonnegative inventory.");
  console.log(JSON.stringify(report, null, 2));
});
