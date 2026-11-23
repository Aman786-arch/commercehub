import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { demoRuntimeConfig } from "./runtime-policy";
import { createDemoService, type DemoGateway } from "./service";
import { signedHeaders, digest } from "./security";
import type { RazorpayPayment } from "@/lib/payments/razorpay";
// Deliberately opt-in: never falls back to the acceptance or Production URL.
test("dedicated PostgreSQL: physical guard, real adapters, concurrent settlement, stock and ownership", { skip: process.env.DEMO_INTEGRATION_CONFIRM !== "commercehub_demo" }, async () => {
    const config = demoRuntimeConfig(), { openDemoDatabase } = await import("./database"), { demoRepository } = await import("./repository");
    const { db, close } = await openDemoDatabase(config);
    try {
        const repo = demoRepository(db), payments = new Map<string, RazorpayPayment>();
        const gateway: DemoGateway = { async createOrder(amount, currency, receipt) { return { id: "order_" + receipt.replaceAll("-", ""), amount, currency, status: "created" }; }, async payment(id) { return payments.get(id)!; }, async orderPayments(id) { return [...payments.values()].filter(p => p.order_id === id); } };
        const handle = createDemoService(config, repo, gateway);
        const client = () => { let token = "", csrf = ""; return { async request(path: string, body?: unknown) { const raw = Buffer.from(body === undefined ? "" : JSON.stringify(body)), method = body === undefined ? "GET" : "POST"; return handle(new Request(config.serviceOrigin + path, { method, headers: signedHeaders(config.sharedSecret, config.storefrontOrigin, method, path, raw, token, csrf), ...(body === undefined ? {} : { body: raw }) })); }, async start() { const r = await this.request("/session", {}); assert.equal(r.status, 200); token = r.headers.get("x-demo-new-session")!; const data = await r.json(); csrf = data.session.csrfToken; return data; } }; };
        const a = client(), b = client(), first = await a.start(), second = await b.start();
        const variant = first.products[0].variantId;
        assert.notEqual(variant, second.products[0].variantId);
        assert.equal((await a.request("/cart", { type: "set", variantId: variant, quantity: 1 })).status, 200);
        const quote = await (await a.request("/checkout")).json();
        const body = { idempotencyKey: randomUUID(), quoteHash: quote.quote.quoteHash };
        const { order } = await (await a.request("/checkout", body)).json();
        assert(order?.id);
        assert.equal((await (await a.request("/checkout", body)).json()).order.id, order.id);
        const initiation = await (await a.request("/payments/initiate", { orderId: order.id })).json();
        assert.equal(initiation.status, "READY");
        const payment: RazorpayPayment = { id: "pay_" + randomUUID().replaceAll("-", ""), order_id: initiation.gatewayOrderId, amount: order.totalMinor, currency: "INR", status: "captured", captured: true };
        payments.set(payment.id, payment);
        const event = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: payment } } }), signature = createHmac("sha256", config.webhookSecret).update(event).digest("hex");
        const hook = () => handle(new Request(config.serviceOrigin + "/webhooks/razorpay", { method: "POST", headers: { "x-razorpay-signature": signature }, body: event }));
        const callback = { commerceOrderId: order.id, gatewayPaymentId: payment.id, signature: createHmac("sha256", config.keySecret).update(payment.order_id + "|" + payment.id).digest("hex") };
        const results = await Promise.all([hook(), a.request("/payments/verify", callback), a.request("/payments/recover", { orderId: order.id })]);
        assert(results.every(r => r.status === 200));
        assert.equal((await hook()).status, 200);
        assert.equal((await db.inventory.findUniqueOrThrow({ where: { variantId: variant } })).quantity, 2);
        assert.equal((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status, "PAID");
        assert.equal(await db.paymentAttempt.count({ where: { orderId: order.id, status: "CAPTURED" } }), 1);
        assert.equal((await b.request("/orders/" + order.id)).status, 404);
        assert.equal((await b.request("/payments/recover", { orderId: order.id })).status, 404);
        assert.equal((await b.request("/payments/verify", callback)).status, 404);
        assert.equal((await db.inventory.findUniqueOrThrow({ where: { variantId: second.products[0].variantId } })).quantity, 3);
        const key = digest("integration-budget:" + randomUUID()), allowed = await Promise.all(Array.from({ length: 10 }, () => repo.consume(key, 3, 60)));
        assert.equal(allowed.filter(Boolean).length, 3);
        // Retain evidence and immutable receipts; only revoke these test sessions.
        await repo.revokeSession(first.session.id);
        await repo.revokeSession(second.session.id);
    }
    finally {
        await close();
    }
});
