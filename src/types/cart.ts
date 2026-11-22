export type CartInputItem = { variantId: string; quantity: number };
export type CartLine = CartInputItem & {
  name: string; variantName: string; sku: string; slug: string;
  image: string; imageAlt: string; priceMinor: number; currency: string;
  stock: number; fulfillableQuantity: number; lineTotalMinor: number;
  status: "available" | "reduced-stock" | "out-of-stock" | "unavailable";
};
export type CartDTO = { items: CartLine[]; totals: { currency: string; minor: number }[] };
export type CartResult = { cart: CartDTO; notice?: string; guestConsumed?: boolean };
export type CartAction = { type: "add" | "set"; variantId: string; quantity: number } |
  { type: "remove"; variantId: string } |
  { type: "merge"; mergeId: string; items: CartInputItem[] };
