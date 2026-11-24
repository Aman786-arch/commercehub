import { isUuid } from "../cart/policy";
import { calculateCheckoutQuote, hash, type CheckoutVariant } from "../orders/pricing";
import type { OrderDTO } from "@/types/order";

export type OwnerTestApproval = { approvalId: string; ownerId: string; variantId: string; sku: string; unitPriceMinor: number; shippingMinor: number; taxMinor: number; totalMinor: number; taxPolicy: "included" | "merchant-approved-exempt" | "unregistered-no-gst-collected"; shippingPolicy: "owner-collection" | "merchant-fixed"; expiresAt: string };
export function ownerTestApproval(value: string | undefined): OwnerTestApproval | null {
  if (!value || value.length > 2048) return null;
  try {
    const a = JSON.parse(value);
    const keys = ["approvalId", "ownerId", "variantId", "sku", "unitPriceMinor", "shippingMinor", "taxMinor", "totalMinor", "taxPolicy", "shippingPolicy", "expiresAt"];
    if (!a || typeof a !== "object" || Array.isArray(a) || Object.keys(a).length !== keys.length || Object.keys(a).some(k => !keys.includes(k))) return null;
    if (![a.approvalId, a.ownerId, a.variantId].every(isUuid) || typeof a.sku !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(a.sku)) return null;
    if (![a.unitPriceMinor, a.shippingMinor, a.taxMinor, a.totalMinor].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 2_147_483_647) || a.unitPriceMinor < 100) return null;
    if (!["included", "merchant-approved-exempt", "unregistered-no-gst-collected"].includes(a.taxPolicy) || a.taxMinor !== 0 || !["owner-collection", "merchant-fixed"].includes(a.shippingPolicy) || a.shippingPolicy === "owner-collection" && a.shippingMinor !== 0) return null;
    if (a.totalMinor !== a.unitPriceMinor + a.shippingMinor || !Number.isFinite(Date.parse(a.expiresAt))) return null;
    return a as OwnerTestApproval;
  } catch { return null; }
}
export function approvalOpen(a: OwnerTestApproval, now = Date.now()) {
  const deadline = Date.parse(a.expiresAt);
  return deadline > now && deadline <= now + 24 * 60 * 60_000;
}
export const ownerTestPolicy = (a: OwnerTestApproval) => "owner-live-test-v1:" + a.approvalId;
export function ownerTestQuote(a: OwnerTestApproval, ownerId: string, variants: CheckoutVariant[]) {
  if (ownerId !== a.ownerId || variants.length !== 1) throw Error("OWNER_TEST_APPROVAL_MISMATCH");
  const v = variants[0];
  if (v.id !== a.variantId || v.sku !== a.sku || v.priceMinor !== a.unitPriceMinor || v.currency !== "INR" || v.product.slug.startsWith("demo-")) throw Error("OWNER_TEST_APPROVAL_MISMATCH");
  const base = calculateCheckoutQuote(ownerId, [{ variantId: a.variantId, quantity: 1 }], variants);
  const amounts = { ...base, shippingMinor: a.shippingMinor, taxMinor: 0, totalMinor: a.totalMinor, pricingPolicyVersion: ownerTestPolicy(a) };
  return { ...amounts, quoteHash: hash({ owner: ownerId, ...amounts, quoteHash: undefined, taxPolicy: a.taxPolicy, shippingPolicy: a.shippingPolicy }) };
}
export function approvedTestOrder(a: OwnerTestApproval, ownerId: string, order: Pick<OrderDTO, "currency" | "subtotalMinor" | "shippingMinor" | "taxMinor" | "totalMinor" | "pricingPolicyVersion" | "items">) {
  const i = order.items[0];
  return ownerId === a.ownerId && order.currency === "INR" && order.pricingPolicyVersion === ownerTestPolicy(a) && order.subtotalMinor === a.unitPriceMinor && order.shippingMinor === a.shippingMinor && order.taxMinor === 0 && order.totalMinor === a.totalMinor && order.items.length === 1 && i.variantId === a.variantId && i.sku === a.sku && i.currency === "INR" && i.quantity === 1 && i.unitPriceMinor === a.unitPriceMinor && i.lineTotalMinor === a.unitPriceMinor;
}
