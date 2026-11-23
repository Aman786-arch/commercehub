import { COMMERCE_CURRENCY } from "../commerce-currency";
import type { CartDTO, CartInputItem, CartLine } from "@/types/cart";
import { MAX_QUANTITY } from "./policy";
import { publicDeployment, livePurchasingEnabled } from "../deployment-policy";

export type CartVariant = {
  id: string; sku: string; name: string; isActive: boolean; priceMinor: number; currency: string;
  inventory: { quantity: number } | null;
  product: { name: string; slug: string; status: string; images: { url: string; altText: string }[] };
};
function publishedVariant(variant: CartVariant | undefined): variant is CartVariant {
  if (!variant?.isActive || variant.product.status !== "ACTIVE" || !Number.isSafeInteger(variant.priceMinor) || variant.priceMinor < 0 || variant.currency !== COMMERCE_CURRENCY) return false;
  try { new Intl.NumberFormat("en", { style: "currency", currency: variant.currency }).format(0); } catch { return false; }
  return true;
}
export function availableStock(variant: CartVariant | undefined) {
  if (publicDeployment(process.env) && !livePurchasingEnabled(process.env)) return 0;
  return calculateAvailableStock(variant);
}
/** Pure inventory calculation for explicitly isolated services. Storefront callers retain availableStock. */
export function calculateAvailableStock(variant: CartVariant | undefined) {
  if (!publishedVariant(variant)) return 0;
  return Math.min(MAX_QUANTITY, Math.max(0, variant.inventory?.quantity ?? 0));
}
export function mapCart(items: CartInputItem[], variants: CartVariant[], stockFor = availableStock): CartDTO {
  const byId = new Map(variants.map(variant => [variant.id, variant]));
  const lines: CartLine[] = items.map(item => {
    const variant = byId.get(item.variantId);
    const published = publishedVariant(variant);
    const stock = stockFor(variant);
    const fulfillableQuantity = Math.min(item.quantity, stock);
    const image = published ? variant.product.images[0] : undefined;
    // Same local-asset policy as the catalog. Never render arbitrary stored URLs.
    const imageUrl = image?.url.startsWith("/images/") && !image.url.includes("..") && !/[?#]/.test(image.url) ? image.url : "/images/product-placeholder.svg";
    return { ...item, name: published ? variant.product.name : "Unavailable item", variantName: published ? variant.name : "", sku: published ? variant.sku : "", slug: published ? variant.product.slug : "",
      image: imageUrl, imageAlt: published ? image?.altText ?? variant.product.name : "Unavailable item",
      priceMinor: published ? variant.priceMinor : 0, currency: published ? variant.currency : "", stock, fulfillableQuantity,
      lineTotalMinor: fulfillableQuantity * (published ? variant.priceMinor : 0),
      status: !published ? "unavailable" : stock === 0 ? "out-of-stock" : fulfillableQuantity < item.quantity ? "reduced-stock" : "available" };
  });
  const sums = new Map<string, number>();
  for (const line of lines) if (line.fulfillableQuantity) sums.set(line.currency, (sums.get(line.currency) ?? 0) + line.lineTotalMinor);
  return { items: lines, totals: [...sums].sort(([a], [b]) => a.localeCompare(b)).map(([currency, minor]) => ({ currency, minor })) };
}
