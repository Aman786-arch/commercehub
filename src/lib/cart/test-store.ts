// Isolated transactional test adapter. Never imported by application code.
import type { CartInputItem } from "@/types/cart";
import type { CartStore, CartTransaction } from "./service";
import type { CartVariant } from "./mapper";

export const variantId = "10000000-0000-4000-8000-000000000001";
export const otherVariantId = "10000000-0000-4000-8000-000000000002";
export const mergeId = "20000000-0000-4000-8000-000000000001";
export function variantFixture(id = variantId): CartVariant {
  return { id, sku: "CH-FIXTURE-INR", name: "Default", priceMinor: 12900, currency: "INR", isActive: true,
    inventory: { quantity: 10 }, product: { name: "Fixture Headphones", slug: "fixture-headphones", status: "ACTIVE", images: [{ url: "/images/headphones.jpg", altText: "Fixture headphones" }] } };
}
export class MemoryCartStore implements CartStore {
  carts = new Map<string, CartInputItem[]>();
  receipts = new Set<string>();
  variants = new Map<string, CartVariant>([[variantId, variantFixture()]]);
  failCommit = false;
  private tail: Promise<unknown> = Promise.resolve();
  async run<T>(owner: string, _mergeId: string | undefined, work: (tx: CartTransaction) => Promise<T>): Promise<T> {
    // Serializable isolation for tests, with atomic commit and rollback. SQL
    // advisory-lock mechanics still require review against an isolated PG DB.
    const operation = this.tail.catch(() => {}).then(async () => {
      let items = structuredClone(this.carts.get(owner) ?? []);
      const receipts = new Set(this.receipts);
      const result = await work({
        items: async () => structuredClone(items),
        variants: async ids => [...this.variants.values()].filter(row => ids.includes(row.id)).map(row => structuredClone(row)),
        put: async (id, quantity) => { items = [...items.filter(item => item.variantId !== id), { variantId: id, quantity }]; },
        remove: async id => { items = items.filter(item => item.variantId !== id); },
        mergeConsumed: async id => receipts.has(id), consumeMerge: async id => { receipts.add(id); },
      });
      if (this.failCommit) throw new Error("Test database disconnected before commit");
      this.carts.set(owner, items); this.receipts = receipts;
      return result;
    });
    this.tail = operation;
    return operation;
  }
}
