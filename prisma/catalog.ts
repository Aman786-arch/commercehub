import { categories, products } from "../src/data/products";

export const SEED_CURRENCY = "USD";
export const INITIAL_QUANTITY = 10;

/** Parse decimal USD amounts without floating-point multiplication or rounding. */
export function usdToMinorUnits(value: number): number {
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw new Error("USD prices must be nonnegative with at most two decimal places.");
  const minor = BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (minor > BigInt(2_147_483_647)) throw new Error("Price exceeds PostgreSQL integer range.");
  return Number(minor);
}

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export const seedCategories = categories.map((category) => ({
  sourceId: category.id,
  slug: slugify(category.name),
  name: category.name,
  description: category.description,
}));

export const seedProducts = products.map((product) => ({
  slug: slugify(product.name),
  sku: `CH-${product.id.toUpperCase()}-DEFAULT`,
  name: product.name,
  description: product.description,
  brand: product.brand,
  categorySlug: seedCategories.find((category) => category.sourceId === product.category)!.slug,
  image: product.image,
  imageAlt: product.imageAlt,
  priceMinor: usdToMinorUnits(product.price),
  compareAtPriceMinor: product.originalPrice === undefined ? null : usdToMinorUnits(product.originalPrice),
  currency: SEED_CURRENCY,
}));

export function assertCatalog(): void {
  if (seedProducts.length !== 8 || seedCategories.length !== 4) {
    throw new Error("Review the seed before changing the expected 8-product, 4-category catalog.");
  }
  for (const values of [seedCategories.map((c) => c.slug), seedProducts.map((p) => p.slug), seedProducts.map((p) => p.sku)]) {
    if (values.some((value) => !value) || new Set(values).size !== values.length) {
      throw new Error("Seed slugs and SKUs must be nonempty and unique.");
    }
  }
  for (const product of seedProducts) {
    if (!seedCategories.some((category) => category.slug === product.categorySlug)) {
      throw new Error("Every seed product must reference a seed category.");
    }
    if (product.compareAtPriceMinor !== null && product.compareAtPriceMinor < product.priceMinor) {
      throw new Error("Compare-at price must be at least the current price.");
    }
  }
}
