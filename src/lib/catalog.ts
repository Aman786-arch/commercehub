import type { CatalogDTO, ProductDTO } from "../types/catalog";

export function minorUnitDigits(currency: string): number {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function formatPrice(minor: number, currency: string): string {
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency", currency,
    minimumFractionDigits: minor % (10 ** minorUnitDigits(currency)) === 0 ? 0 : minorUnitDigits(currency),
  }).format(minor / (10 ** minorUnitDigits(currency)));
}

export function filterProducts(
  catalog: CatalogDTO,
  { query = "", category = "all", savedOnly = false, saved = [], sort = "featured" }:
  { query?: string; category?: string; savedOnly?: boolean; saved?: string[]; sort?: string },
): ProductDTO[] {
  const search = query.trim().toLowerCase();
  return catalog.products.filter((product) =>
    (category === "all" || product.category === category) &&
    (!savedOnly || saved.includes(product.id)) &&
    (!search || `${product.name} ${product.brand} ${product.description} ${catalog.categories.find((item) => item.id === product.category)?.name ?? ""}`.toLowerCase().includes(search)),
  ).sort((a, b) => {
    if (sort === "newest") return Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.slug.localeCompare(b.slug);
    if (sort === "price-low" || sort === "price-high") {
      // Group different currencies; never pretend they have a shared exchange rate.
      return a.currency.localeCompare(b.currency) || (sort === "price-low" ? a.priceMinor - b.priceMinor : b.priceMinor - a.priceMinor);
    }
    return 0;
  });
}

export function selectVariant(product: ProductDTO, variantId: string): ProductDTO {
  const variant = product.variants.find((item) => item.id === variantId);
  if (!variant) return product;
  return { ...product, variantId: variant.id, priceMinor: variant.priceMinor,
    originalPriceMinor: variant.compareAtPriceMinor, currency: variant.currency, stock: variant.stock, inventoryStatus: variant.inventoryStatus };
}

/** Physical availability is separate from the portfolio's purchase restriction. */
export function stockMessage(product: ProductDTO): string {
  const inStock = product.inventoryStatus === "in-stock" || (!product.inventoryStatus && product.stock > 0);
  return product.purchaseDisabled
    ? `${inStock ? "In stock" : "Out of stock"} · Purchases disabled`
    : product.stock > 0 ? `${product.stock} available` : "Out of stock";
}

export function bagTotals(items: { product: ProductDTO; quantity: number }[]): { currency: string; minor: number }[] {
  const totals = new Map<string, number>();
  for (const { product, quantity } of items) {
    if (product.currency !== "INR") continue;
    totals.set(product.currency, (totals.get(product.currency) ?? 0) + product.priceMinor * quantity);
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, minor]) => ({ currency, minor }));
}
