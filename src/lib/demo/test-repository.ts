// In-memory HTTP integration adapter only. Never used by the demo runtime.
import { randomUUID } from "node:crypto";
import { MemoryOrderStore } from "@/lib/orders/test-store";
import { MemoryCartStore, variantFixture } from "@/lib/cart/test-store";
import { decideSettlement } from "@/lib/payments/settlement";
import type { PaymentAttempt } from "@/lib/payments/service";
import type { VerifiedCapture, SettlementResult } from "@/lib/payments/prisma-settlement";
import { DEMO_PRODUCTS } from "./contracts";
import type { DemoRepository, ServiceSession } from "./service";
export function memoryDemoRepository() {
    const orders = new MemoryOrderStore(), cart = new MemoryCartStore();
    orders.variants.clear();
    cart.variants.clear();
    const sessions = new Map<string, ServiceSession>(), owners = new Map<string, string[]>(), attempts = new Map<string, PaymentAttempt>(), counters = new Map<string, {
        count: number;
        until: number;
    }>(), nonces = new Set<string>(), evidence = new Map<string, VerifiedCapture>();
    let tail: Promise<unknown> = Promise.resolve();
    async function settle(c: VerifiedCapture): Promise<SettlementResult> {
        const work = tail.then(() => {
            const row = orders.orders.get(c.commerceOrderId), attempt = attempts.get(c.commerceOrderId);
            if (!row || !attempt || c.gatewayOrderId !== attempt.gatewayOrderId || c.amountMinor !== row.stored.dto.totalMinor || c.currency !== "INR" || evidence.get(c.commerceOrderId)?.gatewayPaymentId !== c.gatewayPaymentId)
                throw Error("Evidence mismatch");
            const dto = row.stored.dto;
            const available = dto.items.every(i => (orders.variants.get(i.variantId)?.inventory?.quantity ?? 0) >= i.quantity);
            const decision = decideSettlement({ paymentVerified: true, orderStatus: dto.status, sameRecordedPayment: attempt.status === "CAPTURED" && c.gatewayPaymentId === evidence.get(dto.id)?.gatewayPaymentId, expired: Date.parse(dto.expiresAt) <= Date.now(), stockAvailable: available });
            if (decision === "ALREADY_SETTLED")
                return decision;
            if (decision !== "SETTLE")
                return "RECONCILIATION_REQUIRED";
            for (const i of dto.items) {
                orders.variants.get(i.variantId)!.inventory!.quantity -= i.quantity;
                cart.variants.get(i.variantId)!.inventory!.quantity -= i.quantity;
            }
            dto.status = "PAID";
            row.stored.activeCheckoutKey = null;
            attempt.status = "CAPTURED";
            return "PAID";
        });
        tail = work.catch(() => { });
        return work as Promise<SettlementResult>;
    }
    const repo: DemoRepository = {
        async session(hash) { const s = sessions.get(hash); return s && s.expiresAt > new Date() ? s : null; },
        async createSession(hash) { const userId = randomUUID(), s = { id: randomUUID(), userId, expiresAt: new Date(Date.now() + 86400000) }; sessions.set(hash, s); const ids = DEMO_PRODUCTS.map(p => { const id = randomUUID(), v = { ...variantFixture(id), sku: `DEMO-${id}`, priceMinor: p.priceMinor, inventory: { quantity: 3 }, product: { ...variantFixture(id).product, id: randomUUID(), name: p.name, slug: `demo-${userId}-${p.code}`, images: [{ url: p.image, altText: p.name }] } }; orders.variants.set(id, structuredClone(v)); cart.variants.set(id, structuredClone(v)); return id; }); owners.set(userId, ids); return s; },
        async revokeSession(id) { for (const [hash, s] of sessions)
            if (s.id === id)
                sessions.delete(hash); },
        async consume(key, max, seconds) { let v = counters.get(key); if (!v || v.until <= Date.now()) {
            v = { count: 0, until: Date.now() + seconds * 1000 };
            counters.set(key, v);
        } return ++v.count <= max; },
        async claimNonce(hash) { if (nonces.has(hash))
            return false; nonces.add(hash); return true; },
        async catalog(owner) { return (owners.get(owner) ?? []).map((id, i) => ({ ...DEMO_PRODUCTS[i], variantId: id, stock: orders.variants.get(id)?.inventory?.quantity ?? 0 })); },
        cart: { run: (owner, merge, work) => cart.run(owner, merge, work).then(r => { orders.carts.set(owner, structuredClone(cart.carts.get(owner) ?? [])); return r; }) },
        orders: { history: (owner, cursor) => orders.history(owner, cursor), run: (owner, work) => orders.run(owner, tx => work({ ...tx, create: async (data) => { if ([...orders.orders.values()].filter(r => r.owner === owner).length >= 5)
                    throw new Error("Order limit"); return tx.create(data); } })) },
        payments: {
            async reserve(owner, id) { const row = orders.orders.get(id); if (row?.owner !== owner || row.stored.dto.status !== "PENDING_PAYMENT" || Date.parse(row.stored.dto.expiresAt) <= Date.now())
                throw Error("PAYMENT_ORDER_UNAVAILABLE"); const existing = attempts.get(id); if (existing)
                return { ...existing, newlyCreated: false }; const a: PaymentAttempt = { id: randomUUID(), gatewayOrderId: null, amountMinor: row.stored.dto.totalMinor, currency: "INR", status: "INITIATING" }; attempts.set(id, a); return { ...a, newlyCreated: true }; },
            async markReady(id, gatewayOrderId, status = "READY") { const a = [...attempts.values()].find(a => a.id === id); if (!a || a.gatewayOrderId && a.gatewayOrderId !== gatewayOrderId)
                throw Error("Conflict"); a.gatewayOrderId = gatewayOrderId; a.status = status; },
        },
        async stored(owner, id) { const row = orders.orders.get(id), a = attempts.get(id); return row?.owner === owner && a?.gatewayOrderId ? { commerceOrderId: id, gatewayOrderId: a.gatewayOrderId, amountMinor: a.amountMinor, currency: "INR" } : null; },
        async attempt(owner, id) { return orders.orders.get(id)?.owner === owner ? attempts.get(id) ?? null : null; },
        async webhookOrder(gatewayId) { const entry = [...attempts].find(([, a]) => a.gatewayOrderId === gatewayId); return entry ? { commerceOrderId: entry[0], gatewayOrderId: gatewayId, amountMinor: entry[1].amountMinor, currency: "INR" } : null; },
        settlement: { async persist(c) { const old = evidence.get(c.commerceOrderId); if (old && old.gatewayPaymentId !== c.gatewayPaymentId)
                throw Error("Conflict"); evidence.set(c.commerceOrderId, c); }, settle, reconcile: async () => "RECONCILIATION_REQUIRED" },
    };
    return { repo, orders, cart, sessions, attempts, evidence };
}
