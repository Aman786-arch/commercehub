import type { CartAction, CartInputItem } from "@/types/cart";
import { CartError, inputItems, isUuid, MAX_LINES, MAX_QUANTITY } from "./policy";

export const GUEST_CART_KEY = "commercehub.cart.guest.v1";
export type GuestBatch = { version: 1; id: string; items: CartInputItem[]; pending: boolean };
export type GuestStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function readGuest(storage: GuestStorage, createId: () => string): GuestBatch {
  try {
    const raw = storage.getItem(GUEST_CART_KEY);
    if (raw && raw.length <= 20_000) {
      const value = JSON.parse(raw);
      if (value?.version === 1 && isUuid(value.id) && typeof value.pending === "boolean") return { version: 1, id: value.id.toLowerCase(), items: inputItems(value.items), pending: value.pending };
    }
  } catch (error) {
    // Invalid/tampered data is discarded. Browser storage errors remain visible.
    if (!(error instanceof SyntaxError) && !(error instanceof CartError)) throw error;
  }
  return { version: 1, id: createId(), items: [], pending: false };
}
export function writeGuest(storage: GuestStorage, batch: GuestBatch) {
  // Persist a strict whitelist. No user IDs, identity, session data or prices.
  storage.setItem(GUEST_CART_KEY, JSON.stringify({ version: 1, id: batch.id, items: inputItems(batch.items), pending: batch.pending }));
}
export function editGuest(batch: GuestBatch, action: Exclude<CartAction, { type: "merge" }>): GuestBatch {
  if (batch.pending) throw new CartError("Your guest bag transfer is awaiting confirmation. Sign in and retry the transfer before changing these items.", 409);
  const items = new Map(batch.items.map(item => [item.variantId, item.quantity]));
  if (action.type === "remove") items.delete(action.variantId);
  else {
    if (!items.has(action.variantId) && items.size >= MAX_LINES) throw new CartError("Your bag can contain at most 100 different items.");
    items.set(action.variantId, Math.min(MAX_QUANTITY, action.type === "add" ? (items.get(action.variantId) ?? 0) + action.quantity : action.quantity));
  }
  return { ...batch, items: [...items].map(([variantId, quantity]) => ({ variantId, quantity })) };
}
export function confirmGuestMerge(storage: GuestStorage, batchId: string): boolean {
  const raw = storage.getItem(GUEST_CART_KEY);
  if (raw && JSON.parse(raw).id === batchId) { storage.removeItem(GUEST_CART_KEY); return true; }
  return false;
}
