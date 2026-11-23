import "server-only";
import { getPrisma } from "../prisma";
import { prismaOrderStore } from "../orders/prisma-store";

/** Reuse the existing owner-scoped cursor; previews come from immutable order items. */
export async function getAccountHistory(owner: string, cursor?: string) {
  const history = await prismaOrderStore.history(owner, cursor);
  const previews = await getPrisma().order.findMany({
    where: { userId: owner, snapshotSealed: true, id: { in: history.orders.map(o => o.id) } },
    select: { id: true, items: { orderBy: { variantId: "asc" }, take: 1, select: { productName: true, imageUrl: true, imageAlt: true, quantity: true } } },
  });
  return { ...history, orders: history.orders.map(o => ({ ...o, preview: previews.find(p => p.id === o.id)?.items[0] })) };
}
