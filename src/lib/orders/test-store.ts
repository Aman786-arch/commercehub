// Isolated adapter for tests/browser fixtures; never imported by the application.
import { randomUUID } from "node:crypto";
import type { CartInputItem } from "@/types/cart";
import type { OrderDTO, SavedAddress } from "@/types/order";
import { variantFixture, variantId } from "@/lib/cart/test-store";
import type { CheckoutVariant } from "./pricing";
import type { OrderStore, StoredOrder } from "./service";
import { OrderError } from "./policy";

export const productId = "30000000-0000-4000-8000-000000000001";
export const shippingFixture = { fullName: "Test Customer", line1: "123 Example Street", line2: "Unit 2", city: "Example City", region: "CA", postalCode: "90210", country: "US" };
export class MemoryOrderStore implements OrderStore {
  carts = new Map<string, CartInputItem[]>();
  variants = new Map<string, CheckoutVariant>([[variantId, { ...variantFixture(), product: { ...variantFixture().product, id: productId } }]]);
  orders = new Map<string, { owner: string; key: string; stored: StoredOrder }>();
  saved = new Map<string, { owner: string; address: SavedAddress }>();
  failCommit = false;
  private queue: Promise<unknown> = Promise.resolve();
  async run<T>(owner: string, work: Parameters<OrderStore["run"]>[1]): Promise<T> {
    const operation = this.queue.catch(() => {}).then(async () => {
      const orders = structuredClone(this.orders); const addresses = structuredClone(this.saved);
      const owned = (id: string) => { const record = orders.get(id); return record?.owner === owner ? structuredClone(record.stored) : null; };
      const result = await work({
        cart: async () => structuredClone(this.carts.get(owner) ?? []),
        variants: async ids => structuredClone([...this.variants.values()].filter(row => ids.includes(row.id))),
        addresses: async () => structuredClone([...addresses.values()].filter(row => row.owner === owner).map(row => row.address).slice(0, 20)),
        address: async id => addresses.get(id)?.owner === owner ? structuredClone(addresses.get(id)!.address) : null,
        saveAddress: async shipping => { const id = randomUUID(); addresses.set(id, { owner, address: { id, ...structuredClone(shipping) } }); return id; },
        byKey: async key => structuredClone([...orders.values()].find(row => row.owner === owner && row.key === key)?.stored ?? null),
        byActiveKey: async key => structuredClone([...orders.values()].find(row => row.owner === owner && row.stored.activeCheckoutKey === key)?.stored ?? null),
        order: async id => owned(id),
        create: async data => {
          const id = randomUUID(); const dto: OrderDTO = { ...structuredClone(data.quote), id, version: 0, status: "PENDING_PAYMENT", shipping: structuredClone(data.shipping), contactEmail: data.input.contactEmail, contactPhone: data.input.contactPhone, createdAt: new Date().toISOString(), expiresAt: data.expiresAt.toISOString(), cancelledAt: null, fulfilledAt: null };
          orders.set(id, { owner, key: data.input.idempotencyKey, stored: { dto, requestHash: data.requestHash, activeCheckoutKey: data.activeCheckoutKey } }); return structuredClone(dto);
        },
        cancel: async (id, version) => {
          const record = orders.get(id);
          if (record?.owner !== owner || record.stored.dto.version !== version || record.stored.dto.status !== "PENDING_PAYMENT") throw new OrderError("Order changed.", 409);
          record.stored.dto = { ...record.stored.dto, status: "CANCELLED", version: version + 1, cancelledAt: new Date().toISOString() }; record.stored.activeCheckoutKey = null;
          return structuredClone(record.stored.dto);
        },
      });
      if (this.failCommit) throw new Error("Private database connection failure");
      this.orders = orders; this.saved = addresses;
      return result as T;
    });
    this.queue = operation; return operation;
  }
  async history(owner: string, cursor?: string) {
    const rows = [...this.orders].filter(([, row]) => row.owner === owner).map(([, row]) => row.stored.dto).reverse();
    const index = cursor ? rows.findIndex(row => row.id === cursor) : -1;
    if (cursor && index < 0) throw new OrderError("Order page not found.", 404);
    const page = rows.slice(index + 1, index + 22);
    return { orders: page.slice(0, 20).map(({ id, status, currency, totalMinor, createdAt, expiresAt }) => ({ id, status, currency, totalMinor, createdAt, expiresAt })), nextCursor: page.length > 20 ? page[19].id : null };
  }
}
