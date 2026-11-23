import { COMMERCE_CURRENCY } from "@/lib/commerce-currency";
import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { OrderDTO, SavedAddress } from "@/types/order";
import { OrderError, shippingAddress } from "./policy";
import type { OrderStore, StoredOrder, NewOrder } from "./service";

const orderSelection = {
  id: true, userId: true, requestHash: true, activeCheckoutKey: true, status: true, version: true,
  currency: true, subtotalMinor: true, shippingMinor: true, taxMinor: true, totalMinor: true, pricingPolicyVersion: true, quoteHash: true,
  contactEmail: true, contactPhone: true, shippingSnapshot: true, createdAt: true, expiresAt: true, cancelledAt: true, fulfilledAt: true,
  items: { orderBy: { variantId: "asc" as const }, select: { variantId: true, productId: true, productName: true, productSlug: true, variantName: true, sku: true, imageUrl: true, imageAlt: true, quantity: true, unitPriceMinor: true, currency: true, lineTotalMinor: true } },
} satisfies Prisma.OrderSelect;
type Row = Prisma.OrderGetPayload<{ select: typeof orderSelection }>;
function stored(row: Row | null): StoredOrder | null {
  if (!row) return null;
  const dto: OrderDTO = { id: row.id, status: row.status, version: row.version, currency: row.currency, subtotalMinor: row.subtotalMinor,
    shippingMinor: row.shippingMinor, taxMinor: row.taxMinor, totalMinor: row.totalMinor, pricingPolicyVersion: row.pricingPolicyVersion, quoteHash: row.quoteHash,
    contactEmail: row.contactEmail, contactPhone: row.contactPhone, shipping: shippingAddress(row.shippingSnapshot), items: row.items,
    createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(), cancelledAt: row.cancelledAt?.toISOString() ?? null, fulfilledAt: row.fulfilledAt?.toISOString() ?? null };
  return { dto, requestHash: row.requestHash, activeCheckoutKey: row.activeCheckoutKey };
}
const addressSelection = { id: true, fullName: true, line1: true, line2: true, city: true, region: true, postalCode: true, country: true } satisfies Prisma.AddressSelect;
// Do not pass an id into strict shipping validation.
function savedAddress(row: Prisma.AddressGetPayload<{ select: typeof addressSelection }>): SavedAddress {
  const { id, ...address } = row;
  return { id, ...shippingAddress({ ...address, line2: address.line2 ?? "" }) };
}

export function createPrismaOrderStore(database: () => PrismaClient, beforeCreate?: (tx: Prisma.TransactionClient, owner: string, order: NewOrder) => Promise<void>): OrderStore { return {
  async run(owner, work) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await database().$transaction(async tx => {
          // Same lock as cart writes: checkout sees an atomic cart snapshot.
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`cart-owner:${owner}`}, 0))::text`;
          return work({
            cart: () => tx.cartItem.findMany({ where: { cart: { userId: owner } }, select: { variantId: true, quantity: true }, orderBy: { variantId: "asc" } }),
            variants: ids => tx.productVariant.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, name: true, isActive: true, priceMinor: true, currency: true, inventory: { select: { quantity: true } }, product: { select: { id: true, name: true, slug: true, status: true, images: { orderBy: { position: "asc" }, take: 1, select: { url: true, altText: true } } } } } }),
            addresses: async () => (await tx.address.findMany({ where: { userId: owner }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 20, select: addressSelection })).map(savedAddress),
            address: async id => { const row = await tx.address.findFirst({ where: { id, userId: owner }, select: addressSelection }); return row ? savedAddress(row) : null; },
            saveAddress: async shipping => (await tx.address.create({ data: { ...shipping, userId: owner }, select: { id: true } })).id,
            byKey: async idempotencyKey => stored(await tx.order.findFirst({ where: { userId: owner, idempotencyKey, snapshotSealed: true }, select: orderSelection })),
            byActiveKey: async activeCheckoutKey => stored(await tx.order.findFirst({ where: { userId: owner, activeCheckoutKey, snapshotSealed: true }, select: orderSelection })),
            order: async id => stored(await tx.order.findFirst({ where: { id, userId: owner, snapshotSealed: true }, select: orderSelection })),
            create: async data => {
              if (beforeCreate) await beforeCreate(tx, owner, data);
              const { input, quote, shipping, addressId, requestHash, activeCheckoutKey, expiresAt } = data;
              if (quote.currency !== COMMERCE_CURRENCY || quote.items.some(item => item.currency !== COMMERCE_CURRENCY)) {
                throw new OrderError("New orders require INR-priced snapshots.", 409);
              }
              const row = await tx.order.create({ data: { userId: owner, idempotencyKey: input.idempotencyKey, requestHash, activeCheckoutKey,
                quoteHash: quote.quoteHash, status: "PENDING_PAYMENT", currency: quote.currency, subtotalMinor: quote.subtotalMinor, shippingMinor: quote.shippingMinor, taxMinor: quote.taxMinor, totalMinor: quote.totalMinor, pricingPolicyVersion: quote.pricingPolicyVersion,
                contactEmail: input.contactEmail, contactPhone: input.contactPhone, shippingSnapshot: { ...shipping }, addressId, expiresAt,
                items: { createMany: { data: quote.items } },
              }, select: { id: true } });
              const sealed = await tx.order.update({ where: { id: row.id }, data: { snapshotSealed: true }, select: orderSelection });
              return stored(sealed)!.dto;
            },
            cancel: async (id, version) => {
              const result = await tx.order.updateMany({ where: { id, userId: owner, status: "PENDING_PAYMENT", version, snapshotSealed: true }, data: { status: "CANCELLED", activeCheckoutKey: null, cancelledAt: new Date(), version: { increment: 1 } } });
              if (result.count !== 1) throw new OrderError("This order changed. Refresh before trying again.", 409);
              return stored(await tx.order.findFirst({ where: { id, userId: owner }, select: orderSelection }))!.dto;
            },
          });
        }, { isolationLevel: "ReadCommitted", maxWait: 5_000, timeout: 20_000 });
      } catch (error) {
        if (attempt >= 2 || !error || typeof error !== "object" || !("code" in error) || error.code !== "P2034") throw error;
      }
    }
  },
  async history(owner, cursor) {
    return database().$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const anchor = cursor ? await tx.order.findFirst({ where: { id: cursor, userId: owner, snapshotSealed: true }, select: { id: true, createdAt: true } }) : null;
      if (cursor && !anchor) throw new OrderError("Order page not found.", 404);
      const rows = await tx.order.findMany({ where: { userId: owner, snapshotSealed: true, ...(anchor ? { OR: [{ createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } }] } : {}) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 21,
        select: { id: true, status: true, currency: true, totalMinor: true, createdAt: true, expiresAt: true } });
      return { orders: rows.slice(0, 20).map(row => ({ ...row, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString() })), nextCursor: rows.length > 20 ? rows[19].id : null };
    }, { isolationLevel: "RepeatableRead" });
  },
};
}
export const prismaOrderStore = createPrismaOrderStore(getPrisma);
