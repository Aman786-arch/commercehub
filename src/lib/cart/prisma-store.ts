import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { CartStore } from "./service";
import { mapCart } from "./mapper";
import type { CartInputItem } from "@/types/cart";

const selection = {
  id: true, sku: true, name: true, isActive: true, priceMinor: true, currency: true,
  inventory: { select: { quantity: true } },
  product: { select: { name: true, slug: true, status: true, images: { orderBy: { position: "asc" as const }, take: 1, select: { url: true, altText: true } } } },
} satisfies Prisma.ProductVariantSelect;

export function createPrismaCartStore(database: () => PrismaClient): CartStore { return {
  async run(owner, mergeId, work) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await database().$transaction(async tx => {
          // Serialize across processes even before a customer's cart exists.
          // Every merge locks its global transfer ID first, then its owner.
          if (mergeId) await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cart-merge:${mergeId}`}, 0))::text`;
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cart-owner:${owner}`}, 0))::text`;
          let cart = await tx.cart.findUnique({ where: { userId: owner }, select: { id: true } });
          const ensure = async () => cart ??= await tx.cart.create({ data: { userId: owner }, select: { id: true } });
          return work({
            items: async () => cart ? tx.cartItem.findMany({ where: { cartId: cart.id }, select: { variantId: true, quantity: true }, orderBy: { createdAt: "asc" } }) : [],
            variants: ids => tx.productVariant.findMany({ where: { id: { in: ids } }, select: selection }),
            put: async (variantId, quantity) => {
              const current = await ensure();
              await tx.cartItem.upsert({ where: { cartId_variantId: { cartId: current.id, variantId } }, create: { cartId: current.id, variantId, quantity }, update: { quantity } });
              await tx.cart.update({ where: { id: current.id }, data: { updatedAt: new Date() } });
            },
            remove: async variantId => {
              if (cart) { await tx.cartItem.deleteMany({ where: { cartId: cart.id, variantId } }); await tx.cart.update({ where: { id: cart.id }, data: { updatedAt: new Date() } }); }
            },
            mergeConsumed: async id => !!await tx.cartMerge.findUnique({ where: { id }, select: { id: true } }),
            consumeMerge: async id => { const current = await ensure(); await tx.cartMerge.create({ data: { id, cartId: current.id } }); },
          });
        }, { isolationLevel: "ReadCommitted", maxWait: 5_000, timeout: 15_000 });
      } catch (error) {
        if (attempt >= 2 || !error || typeof error !== "object" || !("code" in error) || error.code !== "P2034") throw error;
      }
    }
  },
};
}
export const prismaCartStore = createPrismaCartStore(getPrisma);

export async function previewGuestCart(items: CartInputItem[]) {
  // Public active catalog data only; no customer cart or identity is returned.
  const variants = await getPrisma().productVariant.findMany({ where: { id: { in: items.map(item => item.variantId) } }, select: selection });
  return mapCart(items, variants);
}
