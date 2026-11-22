import { normalizeEmail } from "@/lib/auth/policy";
import { isUuid } from "@/lib/cart/policy";
import type { CheckoutInput, OrderStatus, ShippingAddress } from "@/types/order";

export class OrderError extends Error {
  constructor(message: string, public status = 400, public existingOrderId?: string) { super(message); }
}
export const countries = { US: "United States", IN: "India", GB: "United Kingdom", CA: "Canada", AU: "Australia" };
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new OrderError("Invalid checkout request.");
  return value as Record<string, unknown>;
}
export function onlyKeys(value: Record<string, unknown>, keys: string[]) {
  if (Object.keys(value).some(key => !keys.includes(key))) throw new OrderError("Unexpected checkout fields.");
}
function text(value: unknown, name: string, min: number, max: number) {
  if (typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value)) throw new OrderError(`Enter a valid ${name}.`);
  const clean = value.trim().replace(/\s+/g, " ");
  if (clean.length < min || clean.length > max) throw new OrderError(`Enter a valid ${name}.`);
  return clean;
}
export function shippingAddress(value: unknown): ShippingAddress {
  const row = object(value); onlyKeys(row, ["fullName", "line1", "line2", "city", "region", "postalCode", "country"]);
  const country = text(row.country, "country", 2, 2).toUpperCase();
  if (!Object.hasOwn(countries, country)) throw new OrderError("Choose a supported shipping country.");
  const postalCode = text(row.postalCode, "postal code", 3, 12).toUpperCase();
  const patterns: Record<string, RegExp> = { US: /^\d{5}(-\d{4})?$/, IN: /^[1-9]\d{5}$/, GB: /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/, CA: /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/, AU: /^\d{4}$/ };
  if (!patterns[country].test(postalCode)) throw new OrderError("Enter a valid postal code for the selected country.");
  return { fullName: text(row.fullName, "recipient name", 2, 100), line1: text(row.line1, "street address", 3, 200), line2: text(row.line2 ?? "", "address line 2", 0, 200), city: text(row.city, "city", 1, 100), region: text(row.region, "state or region", 1, 100), postalCode, country };
}
export function checkoutInput(value: unknown): CheckoutInput {
  const row = object(value); onlyKeys(row, ["idempotencyKey", "quoteHash", "contactEmail", "contactPhone", "addressId", "shipping", "saveAddress"]);
  if (!isUuid(row.idempotencyKey) || typeof row.quoteHash !== "string" || !/^[a-f0-9]{64}$/.test(row.quoteHash)) throw new OrderError("Refresh checkout before creating an order.");
  const contactEmail = normalizeEmail(row.contactEmail);
  if (!contactEmail) throw new OrderError("Enter a valid contact email.");
  const contactPhone = text(row.contactPhone, "international phone number", 9, 16);
  if (!/^\+[1-9]\d{7,14}$/.test(contactPhone)) throw new OrderError("Use an international phone number, such as + followed by country code and number.");
  if (typeof row.saveAddress !== "boolean") throw new OrderError("Choose whether to save this address.");
  if (row.addressId !== undefined) {
    if (!isUuid(row.addressId) || row.shipping !== undefined || row.saveAddress) throw new OrderError("Choose one saved address or enter a new address.");
    return { idempotencyKey: row.idempotencyKey.toLowerCase(), quoteHash: row.quoteHash, contactEmail, contactPhone, addressId: row.addressId.toLowerCase(), saveAddress: false };
  }
  return { idempotencyKey: row.idempotencyKey.toLowerCase(), quoteHash: row.quoteHash, contactEmail, contactPhone, shipping: shippingAddress(row.shipping), saveAddress: row.saveAddress };
}

/** No trusted payment/fulfillment adapter exists in 6A. Customers may only cancel pending orders. */
export function assertCustomerTransition(from: OrderStatus, to: OrderStatus) {
  if (to === "CANCELLED" && (from === "PENDING_PAYMENT" || from === "CANCELLED")) return;
  throw new OrderError("This order cannot make that transition. Payment and fulfillment processing are not enabled.", 409);
}
