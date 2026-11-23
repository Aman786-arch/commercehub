import { COMMERCE_CURRENCY } from "@/lib/commerce-currency";
import { createHash } from "node:crypto";
import { calculateAvailableStock, type CartVariant } from "@/lib/cart/mapper";
import type { CartInputItem } from "@/types/cart";
import type { CheckoutQuote, OrderLine } from "@/types/order";
import { OrderError } from "./policy";
import { publicDeployment, livePurchasingEnabled } from "../deployment-policy";

export type CheckoutVariant = CartVariant & { product: CartVariant["product"] & { id: string } };
export const PRICING_POLICY = "foundation-inr-preview-v2";
export const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function priceCheckout(owner: string, items: CartInputItem[], variants: CheckoutVariant[]): CheckoutQuote {
  if (publicDeployment(process.env) && !livePurchasingEnabled(process.env)) throw new OrderError(process.env.COMMERCEHUB_CHECKOUT_PAUSED === "true" ? "New purchases are paused. Your existing order history and payment recovery remain available." : "This portfolio does not accept purchases or new orders. Your existing order history remains available.", 409);
  return calculateCheckoutQuote(owner, items, variants);
}

/** Pure snapshot calculation. Demo callers must first enforce their own runtime and amount policy. */
export function calculateCheckoutQuote(owner: string, items: CartInputItem[], variants: CheckoutVariant[]): CheckoutQuote {
  if (!items.length) throw new OrderError("Your bag is empty. Add an item before checkout.", 409);
  if (items.length > 100 || new Set(items.map(item => item.variantId)).size !== items.length) throw new OrderError("Your bag needs to be refreshed.", 409);
  const rows = new Map(variants.map(variant => [variant.id, variant]));
  const lines: OrderLine[] = [...items].sort((a, b) => a.variantId.localeCompare(b.variantId)).map(item => {
    const variant = rows.get(item.variantId);
    if (variant && variant.currency !== COMMERCE_CURRENCY) throw new OrderError("New checkout requires INR-priced items. Remove legacy items and select the INR catalog.", 409);
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99 || !variant || calculateAvailableStock(variant) < item.quantity) throw new OrderError("One or more items are unavailable or exceed current stock. Update your bag before checkout.", 409);
    const image = variant.product.images[0];
    const imageUrl = image?.url.startsWith("/images/") && !image.url.includes("..") && !/[?#]/.test(image.url) ? image.url : "/images/product-placeholder.svg";
    const lineTotalMinor = item.quantity * variant.priceMinor;
    if (!Number.isSafeInteger(lineTotalMinor) || lineTotalMinor > 2_147_483_647) throw new OrderError("This order exceeds the supported amount limit.", 409);
    return { variantId: variant.id, productId: variant.product.id, productName: variant.product.name, productSlug: variant.product.slug, variantName: variant.name, sku: variant.sku, imageUrl, imageAlt: image?.altText ?? variant.product.name, quantity: item.quantity, unitPriceMinor: variant.priceMinor, currency: variant.currency, lineTotalMinor };
  });
  const currency = lines[0].currency;
  if (lines.some(line => line.currency !== currency)) throw new OrderError("Checkout supports one currency per order. Keep items in a single currency in your bag.", 409);
  const subtotalMinor = lines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
  if (!Number.isSafeInteger(subtotalMinor) || subtotalMinor > 2_147_483_647) throw new OrderError("This order exceeds the supported amount limit.", 409);
  const amounts = { items: lines, currency, subtotalMinor, shippingMinor: 0, taxMinor: 0, totalMinor: subtotalMinor, pricingPolicyVersion: PRICING_POLICY };
  return { ...amounts, quoteHash: hash({ owner, ...amounts }) };
}
