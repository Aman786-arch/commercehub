import type { CartAction, CartInputItem, CartResult } from "@/types/cart";
import { availableStock, mapCart, type CartVariant } from "./mapper";
import { CartError, MAX_LINES, MAX_QUANTITY } from "./policy";

/** All methods run inside one owner-locked database transaction. */
export interface CartTransaction {
  items(): Promise<CartInputItem[]>;
  variants(ids: string[]): Promise<CartVariant[]>;
  put(variantId: string, quantity: number): Promise<void>;
  remove(variantId: string): Promise<void>;
  mergeConsumed(id: string): Promise<boolean>;
  consumeMerge(id: string): Promise<void>;
}
export interface CartStore {
  run<T>(owner: string, mergeId: string | undefined, work: (tx: CartTransaction) => Promise<T>): Promise<T>;
}
export async function cartOperation(store: CartStore, owner: string, action?: CartAction, policy = { stock: availableStock, map: mapCart }): Promise<CartResult> {
  return store.run(owner, action?.type === "merge" ? action.mergeId : undefined, async tx => {
    let notice: string | undefined;
    if (action?.type === "merge") {
      if (await tx.mergeConsumed(action.mergeId)) notice = "Your guest bag transfer has already been processed.";
      else {
        const existing = new Map((await tx.items()).map(item => [item.variantId, item.quantity]));
        const variants = new Map((await tx.variants(action.items.map(item => item.variantId))).map(variant => [variant.id, variant]));
        let adjusted = false;
        for (const item of action.items) {
          const stock = policy.stock(variants.get(item.variantId));
          if (!stock || (!existing.has(item.variantId) && existing.size >= MAX_LINES)) { adjusted = true; continue; }
          const requested = (existing.get(item.variantId) ?? 0) + item.quantity;
          const quantity = Math.min(stock, MAX_QUANTITY, requested);
          adjusted ||= quantity !== requested;
          await tx.put(item.variantId, quantity); existing.set(item.variantId, quantity);
        }
        await tx.consumeMerge(action.mergeId);
        notice = adjusted ? "Guest bag transferred. Some items were reduced or omitted because availability or bag limits changed." : "Your guest bag is now saved to your account.";
      }
    } else if (action?.type === "remove") await tx.remove(action.variantId);
    else if (action) {
      const items = await tx.items();
      const existing = items.find(item => item.variantId === action.variantId);
      if (!existing && items.length >= MAX_LINES) throw new CartError("Your bag can contain at most 100 different items.", 409);
      const [variant] = await tx.variants([action.variantId]);
      const stock = policy.stock(variant);
      if (!stock) throw new CartError("This item is currently unavailable or out of stock.", 409);
      const requested = action.type === "add" ? (existing?.quantity ?? 0) + action.quantity : action.quantity;
      const quantity = Math.min(requested, stock, MAX_QUANTITY);
      await tx.put(action.variantId, quantity);
      if (quantity !== requested) notice = "Quantity adjusted to the current stock or bag limit.";
    }
    const items = await tx.items();
    return { cart: policy.map(items, await tx.variants(items.map(item => item.variantId))), ...(notice ? { notice } : {}), ...(action?.type === "merge" ? { guestConsumed: true } : {}) };
  });
}
