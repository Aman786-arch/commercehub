import type { CartAction, CartInputItem } from "@/types/cart";

export const MAX_QUANTITY = 99;
export const MAX_LINES = 100;
export const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export class CartError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CartError("Invalid bag request.");
  return value as Record<string, unknown>;
}
function keys(row: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(row).some(key => !allowed.includes(key))) throw new CartError("Unexpected bag fields.");
}
export function inputItems(value: unknown): CartInputItem[] {
  if (!Array.isArray(value) || value.length > MAX_LINES) throw new CartError("A bag can contain at most 100 different items.");
  const quantities = new Map<string, number>();
  for (const entry of value) {
    const row = record(entry); keys(row, ["variantId", "quantity"]);
    if (!isUuid(row.variantId) || !Number.isInteger(row.quantity) || (row.quantity as number) < 1 || (row.quantity as number) > MAX_QUANTITY) throw new CartError("Choose a valid item and quantity from 1 to 99.");
    const id = row.variantId.toLowerCase();
    quantities.set(id, Math.min(MAX_QUANTITY, (quantities.get(id) ?? 0) + (row.quantity as number)));
  }
  return [...quantities].map(([variantId, quantity]) => ({ variantId, quantity }));
}
export function parseCartAction(value: unknown): CartAction {
  const row = record(value);
  if (row.type === "merge") {
    keys(row, ["type", "mergeId", "items"]);
    if (!isUuid(row.mergeId)) throw new CartError("Invalid bag transfer.");
    const items = inputItems(row.items);
    if (!items.length) throw new CartError("There are no guest items to transfer.");
    return { type: "merge", mergeId: row.mergeId.toLowerCase(), items };
  }
  if (typeof row.type !== "string" || !["add", "set", "remove"].includes(row.type) || !isUuid(row.variantId)) throw new CartError("Invalid bag request.");
  if (row.type === "remove") { keys(row, ["type", "variantId"]); return { type: "remove", variantId: row.variantId.toLowerCase() }; }
  keys(row, ["type", "variantId", "quantity"]);
  const [item] = inputItems([{ variantId: row.variantId, quantity: row.quantity }]);
  return { type: row.type as "add" | "set", ...item };
}
