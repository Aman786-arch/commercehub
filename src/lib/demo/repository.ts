import "server-only";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPrismaCartStore } from "@/lib/cart/prisma-store";
import { createPrismaOrderStore } from "@/lib/orders/prisma-store";
import { createPrismaPaymentStore } from "@/lib/payments/prisma-store";
import { recordCaptureEvidence, recordCaptureForReconciliation, recordVerifiedCapture } from "@/lib/payments/prisma-settlement";
import { DEMO_PRODUCTS, DEMO_SESSION_SECONDS } from "./contracts";
import type { DemoRepository } from "./service";
import { DemoError } from "./security";
/** The caller supplies only a physically verified, dedicated demo database. No global Prisma injection. */
export function demoRepository(db: PrismaClient): DemoRepository {
    const orders = createPrismaOrderStore(() => db, async (tx, owner, data) => {
        // Same transaction/owner lock: no second pool connection or concurrent limit race.
        if (await tx.order.count({ where: { userId: owner } }) >= 5)
            throw new DemoError("This demo session has reached its five-order limit.", 429);
        const variants = await tx.productVariant.findMany({ where: { id: { in: data.quote.items.map(i => i.variantId) }, product: { slug: { startsWith: `demo-${owner}-` } } }, select: { id: true } });
        const allowed = new Set(variants.map(v => v.id));
        if (data.quote.items.some(i => !allowed.has(i.variantId) || i.quantity !== 1))
            throw new DemoError("Invalid demo inventory.", 409);
    });
    const catalog = async (owner: string) => {
        const variants = await db.productVariant.findMany({ where: { product: { slug: { startsWith: `demo-${owner}-` } }, isActive: true }, include: { inventory: true, product: true } });
        return DEMO_PRODUCTS.flatMap(p => { const v = variants.find(v => v.product.slug === `demo-${owner}-${p.code}`); return v ? [{ ...p, variantId: v.id, stock: v.inventory?.quantity ?? 0 }] : []; });
    };
    const stored = async (owner: string, orderId: string) => {
        const row = await db.order.findFirst({ where: { id: orderId, userId: owner, snapshotSealed: true, currency: "INR" }, include: { paymentAttempts: true } });
        const a = row?.paymentAttempts[0];
        return row && a?.gatewayOrderId && a.amountMinor === row.totalMinor && a.currency === row.currency ? { commerceOrderId: row.id, gatewayOrderId: a.gatewayOrderId, amountMinor: row.totalMinor, currency: "INR" as const } : null;
    };
    return {
        session: hash => db.session.findFirst({ where: { token: hash, expiresAt: { gt: new Date() } }, select: { id: true, userId: true, expiresAt: true } }),
        async createSession(hash) {
            return db.$transaction(async (tx) => {
                const id = randomUUID();
                await tx.user.create({ data: { id, name: "Demo Visitor", email: `demo-${id}@example.invalid` } });
                const category = await tx.category.create({ data: { slug: `demo-${id}`, name: "Private demonstration" } });
                for (const p of DEMO_PRODUCTS)
                    await tx.product.create({ data: { slug: `demo-${id}-${p.code}`, name: p.name, description: p.detail, status: "ACTIVE", categoryId: category.id, images: { create: { url: p.image, altText: p.name, position: 0 } }, variants: { create: { sku: `DEMO-${id}-${p.code}`, name: "Demo edition", currency: "INR", priceMinor: p.priceMinor, inventory: { create: { quantity: 3 } } } } } });
                return tx.session.create({ data: { userId: id, token: hash, expiresAt: new Date(Date.now() + DEMO_SESSION_SECONDS * 1000) }, select: { id: true, userId: true, expiresAt: true } });
            }, { timeout: 20000 });
        },
        async revokeSession(id) { await db.session.deleteMany({ where: { id } }); },
        async consume(key, maximum, seconds) {
            // Shared atomic counters survive restarts and work across service instances.
            const rows = await db.$queryRaw<{
                count: number;
            }[]> `INSERT INTO "AuthThrottle" ("key","count","resetAt") VALUES (${key},1,clock_timestamp()+${seconds}*interval '1 second')
        ON CONFLICT ("key") DO UPDATE SET "count"=CASE WHEN "AuthThrottle"."resetAt"<=clock_timestamp() THEN 1 ELSE "AuthThrottle"."count"+1 END,
        "resetAt"=CASE WHEN "AuthThrottle"."resetAt"<=clock_timestamp() THEN clock_timestamp()+${seconds}*interval '1 second' ELSE "AuthThrottle"."resetAt" END RETURNING "count"`;
            return rows[0].count <= maximum;
        },
        async claimNonce(hash) {
            // Expired hop nonces are not payment evidence. Never prune orders/captures.
            await db.authThrottle.deleteMany({ where: { resetAt: { lt: new Date() } } });
            try {
                await db.authThrottle.create({ data: { key: hash, count: 1, resetAt: new Date(Date.now() + 120000) } });
                return true;
            }
            catch (error) {
                if (error && typeof error === "object" && "code" in error && error.code === "P2002")
                    return false;
                throw error;
            }
        },
        catalog,
        cart: createPrismaCartStore(() => db),
        orders,
        payments: createPrismaPaymentStore(() => db), stored,
        async attempt(owner, orderId) { if (!await db.order.findFirst({ where: { id: orderId, userId: owner, snapshotSealed: true }, select: { id: true } }))
            return null; return db.paymentAttempt.findUnique({ where: { orderId } }); },
        async webhookOrder(gatewayId) { const row = await db.paymentAttempt.findUnique({ where: { gatewayOrderId: gatewayId }, include: { order: true } }); if (!row || row.currency !== "INR" || !row.order.snapshotSealed || row.amountMinor !== row.order.totalMinor || row.currency !== row.order.currency)
            return null; return { commerceOrderId: row.orderId, gatewayOrderId: gatewayId, amountMinor: row.amountMinor, currency: "INR" }; },
        settlement: { persist: c => recordCaptureEvidence(c, db), settle: c => recordVerifiedCapture(c, db), reconcile: c => recordCaptureForReconciliation(c, db) },
    };
}
