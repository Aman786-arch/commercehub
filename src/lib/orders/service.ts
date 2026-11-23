import type { CartInputItem } from "@/types/cart";
import type { CheckoutData, CheckoutInput, CheckoutQuote, OrderDTO, OrderHistory, SavedAddress, ShippingAddress } from "@/types/order";
import { assertCustomerTransition, checkoutInput as validateCheckout, OrderError } from "./policy";
import { hash, priceCheckout, type CheckoutVariant } from "./pricing";

export type StoredOrder = { dto: OrderDTO; requestHash: string; activeCheckoutKey: string | null };
export type NewOrder = { input: CheckoutInput; quote: CheckoutQuote; shipping: ShippingAddress; addressId?: string; requestHash: string; activeCheckoutKey: string; expiresAt: Date };
export interface OrderTransaction {
  cart(): Promise<CartInputItem[]>;
  variants(ids: string[]): Promise<CheckoutVariant[]>;
  addresses(): Promise<SavedAddress[]>;
  address(id: string): Promise<SavedAddress | null>;
  saveAddress(value: ShippingAddress): Promise<string>;
  byKey(key: string): Promise<StoredOrder | null>;
  byActiveKey(key: string): Promise<StoredOrder | null>;
  order(id: string): Promise<StoredOrder | null>;
  create(order: NewOrder): Promise<OrderDTO>;
  cancel(id: string, version: number): Promise<OrderDTO>;
}
export interface OrderStore {
  run<T>(owner: string, work: (tx: OrderTransaction) => Promise<T>): Promise<T>;
  history(owner: string, cursor?: string): Promise<OrderHistory>;
}
async function quote(tx: OrderTransaction, owner: string, pricing = priceCheckout) {
  const items = await tx.cart(); return pricing(owner, items, await tx.variants(items.map(item => item.variantId)));
}
export async function checkoutData(store: OrderStore, owner: string, contactEmail: string, pricing = priceCheckout): Promise<CheckoutData> {
  return store.run(owner, async tx => {
    const addresses = await tx.addresses();
    try { return { quote: await quote(tx, owner, pricing), addresses, contactEmail }; }
    catch (error) { if (error instanceof OrderError) return { quote: null, issue: error.message, addresses, contactEmail }; throw error; }
  });
}
export async function createPendingOrder(store: OrderStore, owner: string, input: CheckoutInput, pricing = priceCheckout): Promise<OrderDTO> {
  input = validateCheckout(input);
  return store.run(owner, async tx => {
    const requestHash = hash({ ...input, idempotencyKey: undefined });
    const existing = await tx.byKey(input.idempotencyKey);
    if (existing) {
      if (existing.requestHash !== requestHash) throw new OrderError("This request key was already used with different checkout details. Review your order history.", 409);
      return existing.dto; // Return the original snapshot even if the cart/stock changed.
    }
    const current = await quote(tx, owner, pricing);
    if (input.quoteHash !== current.quoteHash) throw new OrderError("Your bag or prices changed. Refresh checkout and review the new totals.", 409);
    const activeCheckoutKey = hash({ owner, quoteHash: current.quoteHash });
    const active = await tx.byActiveKey(activeCheckoutKey);
    if (active) throw new OrderError("You already have a pending order for this bag. View it or cancel it before creating another.", 409, active.dto.id);
    const saved = input.addressId ? await tx.address(input.addressId) : null;
    if (input.addressId && !saved) throw new OrderError("Shipping address not found.", 404);
    const shipping = input.shipping ?? (saved ? { fullName: saved.fullName, line1: saved.line1, line2: saved.line2, city: saved.city, region: saved.region, postalCode: saved.postalCode, country: saved.country } : null);
    if (!shipping) throw new OrderError("Enter a shipping address.");
    let addressId = saved?.id;
    if (input.saveAddress) {
      if ((await tx.addresses()).length >= 20) throw new OrderError("You have reached the limit of 20 saved addresses. Use the address without saving it.", 409);
      addressId = await tx.saveAddress(shipping);
    }
    return tx.create({ input, quote: current, shipping, addressId, requestHash, activeCheckoutKey, expiresAt: new Date(Date.now() + 30 * 60_000) });
  });
}
export async function ownedOrder(store: OrderStore, owner: string, id: string) {
  return store.run(owner, async tx => {
    const order = await tx.order(id); if (!order) throw new OrderError("Order not found.", 404); return order.dto;
  });
}
export async function cancelPendingOrder(store: OrderStore, owner: string, id: string) {
  return store.run(owner, async tx => {
    const order = await tx.order(id); if (!order) throw new OrderError("Order not found.", 404);
    assertCustomerTransition(order.dto.status, "CANCELLED");
    return order.dto.status === "CANCELLED" ? order.dto : tx.cancel(id, order.dto.version);
  });
}
