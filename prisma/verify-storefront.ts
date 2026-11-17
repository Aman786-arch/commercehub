import assert from "node:assert/strict";
import { getPublicCatalog } from "../src/lib/server/catalog";
import { getPrisma } from "../src/lib/prisma";
import { assertDevelopmentDatabase, runDatabaseScript } from "./dev-database";
import { seedProducts } from "./catalog";

void runDatabaseScript(async (client) => {
  try {
    const expected = await client.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await assertDevelopmentDatabase(tx);
      return tx.product.findMany({
        where: { slug: { in: seedProducts.map((product) => product.slug) } },
        select: { id: true, slug: true, status: true },
      });
    });
    assert.equal(expected.length, 8);
    assert(expected.every((product) => product.status === "ACTIVE"));

    const catalog = await getPublicCatalog();
    assert.equal(catalog.status, "ready");
    for (const product of expected) {
      const dto = catalog.products.find((item) => item.id === product.id && item.slug === product.slug);
      assert(dto);
      assert(dto.images.length > 0 && dto.variants.length > 0);
      assert(dto.stock >= 0);
      assert.equal(dto.currency, "USD");
    }

    const url = new URL(process.argv[2] ?? "http://localhost:3000");
    assert(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    assert.equal(response.status, 200);
    const html = await response.text();
    for (const product of expected) {
      assert(html.includes(`data-product-id="${product.id}" data-product-slug="${product.slug}"`));
    }
    assert(!html.includes("Our collection is temporarily unavailable."));
    assert(!html.includes(process.env.DATABASE_URL!));
    console.log(JSON.stringify({ result: "PASS", database: "commercehub_dev", seededProducts: expected.length,
      activeSeededProducts: expected.filter((product) => product.status === "ACTIVE").length,
      publicProducts: catalog.products.length, categories: catalog.categories.length,
      checked: "Read-only PostgreSQL rows → server DTOs → development HTML with matching real IDs/slugs" }, null, 2));
  } finally {
    await getPrisma().$disconnect();
  }
});
