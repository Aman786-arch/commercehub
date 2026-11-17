import { assertCatalog, INITIAL_QUANTITY, seedCategories, seedProducts } from "./catalog";
import { assertDevelopmentDatabase, runDatabaseScript, SeedSafetyError } from "./dev-database";

void runDatabaseScript(async (client) => {
  assertCatalog();
  const created = { categories: 0, products: 0, images: 0, variants: 0, inventory: 0 };

  await client.$transaction(async (tx) => {
    // No catalog write is allowed until the server confirms the target identity.
    await assertDevelopmentDatabase(tx);
    // Serialize these seed runs without locking unrelated catalog writers.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(674321, 1)::text`;

    const categoryIds = new Map<string, string>();
    for (const expected of seedCategories) {
      let category = await tx.category.findUnique({ where: { slug: expected.slug } });
      if (category) {
        if (category.name !== expected.name || category.description !== expected.description) {
          throw new SeedSafetyError(`Category conflict at ${expected.slug}; no existing data was overwritten.`);
        }
      } else {
        category = await tx.category.create({ data: {
          slug: expected.slug, name: expected.name, description: expected.description,
        } });
        created.categories++;
      }
      categoryIds.set(expected.slug, category.id);
    }

    for (const expected of seedProducts) {
      const categoryId = categoryIds.get(expected.categorySlug)!;
      let product = await tx.product.findUnique({ where: { slug: expected.slug } });
      if (product) {
        if (product.name !== expected.name || product.description !== expected.description ||
            product.brand !== expected.brand || product.categoryId !== categoryId) {
          throw new SeedSafetyError(`Product conflict at ${expected.slug}; no existing data was overwritten.`);
        }
      } else {
        product = await tx.product.create({ data: {
          slug: expected.slug, name: expected.name, description: expected.description,
          brand: expected.brand, categoryId, status: "ACTIVE",
        } });
        created.products++;
      }

      const image = await tx.productImage.findUnique({
        where: { productId_position: { productId: product.id, position: 0 } },
      });
      if (image) {
        if (image.url !== expected.image || image.altText !== expected.imageAlt) {
          throw new SeedSafetyError(`Primary image conflict at ${expected.slug}; no image was replaced.`);
        }
      } else {
        await tx.productImage.create({ data: {
          productId: product.id, url: expected.image, altText: expected.imageAlt, position: 0,
        } });
        created.images++;
      }

      let variant = await tx.productVariant.findUnique({ where: { sku: expected.sku } });
      if (variant) {
        if (variant.productId !== product.id || variant.name !== "Default" ||
            variant.priceMinor !== expected.priceMinor || variant.compareAtPriceMinor !== expected.compareAtPriceMinor ||
            variant.currency !== expected.currency) {
          throw new SeedSafetyError(`Variant conflict at ${expected.sku}; no price, currency, or relationship was overwritten.`);
        }
      } else {
        variant = await tx.productVariant.create({ data: {
          productId: product.id, sku: expected.sku, name: "Default", priceMinor: expected.priceMinor,
          compareAtPriceMinor: expected.compareAtPriceMinor, currency: expected.currency,
        } });
        created.variants++;
      }

      const inventory = await tx.inventory.findUnique({ where: { variantId: variant.id } });
      if (inventory) {
        if (!Number.isInteger(inventory.quantity) || inventory.quantity < 0) {
          throw new SeedSafetyError(`Invalid existing stock at ${expected.sku}; inventory was not reset.`);
        }
      } else {
        await tx.inventory.create({ data: { variantId: variant.id, quantity: INITIAL_QUANTITY } });
        created.inventory++;
      }
    }
  }, { timeout: 60_000, maxWait: 10_000 });

  console.log("Confirmed commercehub_dev/public. Seed committed; existing records and stock preserved.");
  console.log(JSON.stringify({ created, currency: "USD", initialStockForNewInventory: INITIAL_QUANTITY }, null, 2));
});
