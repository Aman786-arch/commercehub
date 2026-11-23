import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { memoryDemoRepository } from "./test-repository";
import { createDemoService, demoPricing, type DemoGateway } from "./service";
import { proxyDemo } from "./proxy";
import { DEMO_COOKIE, type DemoState } from "./contracts";
import { signedHeaders } from "./security";
import { demoRuntimeConfig, verifyDemoConnection } from "./runtime-policy";
import { priceCheckout } from "@/lib/orders/pricing";
import type { RazorpayPayment } from "@/lib/payments/razorpay";
const config = { storefrontOrigin: "https://store.example", serviceOrigin: "https://demo.example", sharedSecret: "hop-" + "a".repeat(60), sessionSecret: "session-" + "b".repeat(60), keyId: "rzp_test_demo", keySecret: "provider-secret", webhookSecret: "webhook-" + "c".repeat(40) };
function setup() {
    const memory = memoryDemoRepository(), payments = new Map<string, RazorpayPayment>(), providerOrders = new Map<string, {
        id: string;
        amount: number;
        currency: string;
        status: string;
    }>();
    let providerCalls = 0;
    const gateway: DemoGateway = { async createOrder(amount, currency, receipt) { providerCalls++; const o = { id: "order_" + receipt.replaceAll("-", ""), amount, currency, status: "created" }; providerOrders.set(receipt, o); return o; }, async findOrder(receipt) { providerCalls++; return providerOrders.get(receipt) ?? null; }, async payment(id) { providerCalls++; const p = payments.get(id); if (!p)
            throw Error("Missing payment"); return p; }, async orderPayments(id) { providerCalls++; return [...payments.values()].filter(p => p.order_id === id); } };
    const service = createDemoService(config, memory.repo, gateway);
    const transport = (async (input, init) => service(new Request(String(input), init))) as typeof fetch;
    const proxyConfig = { backendOrigin: config.serviceOrigin, storefrontOrigin: config.storefrontOrigin, sharedSecret: config.sharedSecret };
    function browser() {
        let cookie = "", state: DemoState = { session: null, products: [] };
        return {
            async call(path: string, body?: unknown, method?: string, headers?: HeadersInit) { const verb = method ?? (body === undefined ? "GET" : "POST"); const h = new Headers({ Origin: config.storefrontOrigin, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json", Cookie: cookie, ...(state.session ? { "x-demo-csrf": state.session.csrfToken } : {}) }); new Headers(headers).forEach((v, k) => h.set(k, v)); const r = await proxyDemo(new Request(config.storefrontOrigin + "/api/demo" + path, { method: verb, headers: h, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), path, proxyConfig, transport); const set = r.headers.get("set-cookie"); if (set)
                cookie = set.split(";")[0]; return r; },
            async start() { const r = await this.call("/session", {}); assert.equal(r.status, 200); state = await r.json(); assert(!JSON.stringify(state).includes("token")); assert(r.headers.get("set-cookie")?.includes("HttpOnly; SameSite=Strict")); assert(r.headers.get("set-cookie")?.includes("Path=/api/demo")); assert(r.headers.get("set-cookie")?.includes("Secure")); return state; },
            state: () => state, cookie: () => cookie,
        };
    }
    return { ...memory, payments, providerOrders, service, transport, proxyConfig, browser, calls: () => providerCalls };
}
async function pending(s: ReturnType<typeof setup>, b: ReturnType<ReturnType<typeof setup>["browser"]>) { const state = await b.start(); assert.equal((await b.call("/cart", { type: "set", variantId: state.products[0].variantId, quantity: 1 })).status, 200); const quote = await (await b.call("/checkout")).json(); const body = { idempotencyKey: randomUUID(), quoteHash: quote.quote.quoteHash }; const result = await b.call("/checkout", body); assert.equal(result.status, 200); const { order } = await result.json(); assert.equal(order.totalMinor, 12901); const again = await b.call("/checkout", body); assert.equal((await again.json()).order.id, order.id); const payment = await (await b.call("/payments/initiate", { orderId: order.id })).json(); assert.equal(payment.status, "READY"); return { order, payment, state }; }
function capture(s: ReturnType<typeof setup>, gatewayOrderId: string) { const payment = { id: "pay_" + randomUUID().replaceAll("-", ""), order_id: gatewayOrderId, amount: 12901, currency: "INR", status: "captured", captured: true }; s.payments.set(payment.id, payment); return payment; }
function event(payment: RazorpayPayment) { const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: payment } } }); return { body, headers: { "x-razorpay-signature": createHmac("sha256", config.webhookSecret).update(body).digest("hex") } }; }
test("demo guest authentication, session reuse, CSRF, expiry, logout and separate inventory", async () => { const s = setup(), a = s.browser(), b = s.browser(); const first = await a.start(); const twice = await (await a.call("/session", {})).json(); assert.equal(twice.session.id, first.session!.id); const second = await b.start(); assert.notEqual(second.products[0].variantId, first.products[0].variantId); assert.equal((await a.call("/cart", { type: "set", variantId: first.products[0].variantId, quantity: 1 }, undefined, { "x-demo-csrf": "bad" })).status, 403); assert.equal((await a.call("/session", {}, "DELETE")).status, 200); assert.equal((await a.call("/orders")).status, 401); const next = await a.start(); assert.notEqual(next.products[0].variantId, first.products[0].variantId); for (const session of s.sessions.values())
    session.expiresAt = new Date(0); assert.equal((await a.call("/orders")).status, 401); });
test("captured callback, webhook replay and recovery settle exactly once across concurrent paths", async () => { const s = setup(), b = s.browser(); const { order, payment, state } = await pending(s, b); const p = capture(s, payment.gatewayOrderId), e = event(p); const callback = { commerceOrderId: order.id, gatewayPaymentId: p.id, signature: createHmac("sha256", config.keySecret).update(payment.gatewayOrderId + "|" + p.id).digest("hex") }; assert.equal((await b.call("/payments/verify", { ...callback, signature: "0".repeat(64) })).status, 401); assert.equal(s.orders.orders.get(order.id)!.stored.dto.status, "PENDING_PAYMENT"); const replies = await Promise.all([b.call("/payments/verify", callback), s.service(new Request(config.serviceOrigin + "/webhooks/razorpay", { method: "POST", ...e })), b.call("/payments/recover", { orderId: order.id })]); assert(replies.every(r => r.status === 200)); assert.equal(s.orders.variants.get(state.products[0].variantId)!.inventory!.quantity, 2); const replay = await s.service(new Request(config.serviceOrigin + "/webhooks/razorpay", { method: "POST", ...e })); assert.equal((await replay.json()).status, "ALREADY_SETTLED"); assert.equal((await (await b.call("/orders/" + order.id)).json()).order.status, "PAID"); assert.equal(s.orders.variants.get(state.products[0].variantId)!.inventory!.quantity, 2); });
test("recovery-first and webhook-first both verify authoritative captured evidence", async () => { for (const first of ["recovery", "webhook"]) {
    const s = setup(), b = s.browser();
    const { order, payment, state } = await pending(s, b);
    const p = capture(s, payment.gatewayOrderId), e = event(p);
    if (first === "recovery")
        assert.equal((await b.call("/payments/recover", { orderId: order.id })).status, 200);
    else
        assert.equal((await s.service(new Request(config.serviceOrigin + "/webhooks/razorpay", { method: "POST", ...e }))).status, 200);
    assert.equal((await (await b.call("/payments/recover", { orderId: order.id })).json()).status, "ALREADY_SETTLED");
    assert.equal(s.orders.variants.get(state.products[0].variantId)!.inventory!.quantity, 2);
} });
test("cross-user detail, recovery, verification, history and inventory isolation reject before provider calls", async () => { const s = setup(), a = s.browser(), b = s.browser(); const { order, state } = await pending(s, a); await b.start(); const calls = s.calls(); for (const [path, body] of [["/orders/" + order.id, undefined], ["/payments/recover", { orderId: order.id }], ["/payments/verify", { commerceOrderId: order.id, gatewayPaymentId: "pay_other", signature: "0".repeat(64) }], ["/cart", { type: "set", variantId: state.products[0].variantId, quantity: 1 }]] as const)
    assert.equal((await b.call(path, body)).status, 404); assert.equal(s.calls(), calls); assert.equal((await (await b.call("/orders")).json()).orders.length, 0); });
test("strict request schemas, immutable amounts, quantity boundaries, unpaid/authorized and expired orders", async () => { const s = setup(), b = s.browser(); const { state, order, payment } = await pending(s, b); for (const body of [{ type: "set", variantId: state.products[0].variantId, quantity: 99 }, { type: "set", variantId: state.products[0].variantId, quantity: 1, priceMinor: 1 }])
    assert.equal((await b.call("/cart", body)).status, 400); assert.equal((await b.call("/checkout", { idempotencyKey: randomUUID(), quoteHash: "0".repeat(64), totalMinor: 1 })).status, 400); assert.equal((await b.call("/payments/recover", { orderId: order.id })).status, 409); const p = capture(s, payment.gatewayOrderId); p.status = "authorized"; p.captured = false; assert.equal((await b.call("/payments/recover", { orderId: order.id })).status, 409); assert.equal((await b.call("/orders/" + order.id, { action: "cancel" })).status, 409); p.status = "captured"; p.captured = true; s.orders.orders.get(order.id)!.stored.dto.expiresAt = new Date(0).toISOString(); assert.equal((await (await b.call("/payments/recover", { orderId: order.id })).json()).status, "RECONCILIATION_REQUIRED"); assert.equal(s.orders.variants.get(state.products[0].variantId)!.inventory!.quantity, 3); });
test("stock exhaustion never restocks a session; per-session and global rates fail closed", async () => { const s = setup(), b = s.browser(); const state = await b.start(); s.orders.variants.get(state.products[0].variantId)!.inventory!.quantity = 0; s.cart.variants.get(state.products[0].variantId)!.inventory!.quantity = 0; assert.equal((await b.call("/cart", { type: "set", variantId: state.products[0].variantId, quantity: 1 })).status, 409); let denied = false; for (let n = 0; n < 65; n++) {
    const r = await b.call("/cart");
    if (r.status === 429) {
        denied = true;
        assert.equal(r.headers.get("retry-after"), "60");
        break;
    }
} assert(denied); let created = 0; for (let n = 0; n < 12; n++) {
    const r = await s.browser().call("/session", {});
    if (r.status === 200)
        created++;
    else {
        assert.equal(r.status, 429);
        break;
    }
} assert(created < 10); });
test("proxy strips storefront credentials, fails closed and rejects origin, route, query and oversize attacks", async () => { const s = setup(); let called = false; assert.equal((await proxyDemo(new Request(config.storefrontOrigin + "/api/demo/session"), "/session", null, async () => { called = true; throw Error(); })).status, 503); assert(!called); const b = s.browser(); await b.start(); assert(!b.cookie().includes("secret")); assert(b.cookie().startsWith(DEMO_COOKIE + "=")); assert.equal((await b.call("/cart", {}, undefined, { Origin: "https://evil.example" })).status, 403); assert.equal((await b.call("/session", {}, undefined, { "Sec-Fetch-Site": "cross-site" })).status, 403); assert.equal((await b.call("/cart", { text: "x".repeat(9000) })).status, 413); for (const path of ["/webhooks/razorpay", "/api/payments/initiate", "//evil.example", "/session?x=1"])
    assert.equal((await b.call(path)).status, 404); const r = await proxyDemo(new Request(config.storefrontOrigin + "/api/demo/session", { headers: { Cookie: "commercehub.session=REAL; commercehub.demo.session=" + "a".repeat(64), Authorization: "Bearer REAL" } }), "/session", s.proxyConfig, (async (url, init) => { const h = new Headers(init?.headers); assert.equal(h.get("authorization"), null); assert.equal(h.get("cookie"), null); assert.equal(h.get("x-demo-session"), "a".repeat(64)); return s.transport(url, init); }) as typeof fetch); assert.equal(r.status, 200); });
test("service hop rejects unsigned, replayed, stale and modified requests; webhook HMAC is independent", async () => { const s = setup(); const raw = Buffer.from("{}"), h = signedHeaders(config.sharedSecret, config.storefrontOrigin, "POST", "/session", raw); const request = () => new Request(config.serviceOrigin + "/session", { method: "POST", headers: h, body: raw }); assert.equal((await s.service(new Request(config.serviceOrigin + "/session", { method: "POST", body: raw }))).status, 401); assert.equal((await s.service(request())).status, 200); assert.equal((await s.service(request())).status, 409); const stale = new Headers(h); stale.set("x-demo-time", "1000000000000"); assert.equal((await s.service(new Request(config.serviceOrigin + "/session", { method: "POST", headers: stale, body: raw }))).status, 401); assert.equal((await s.service(new Request(config.serviceOrigin + "/webhooks/razorpay", { method: "POST", headers: { "x-razorpay-signature": "0".repeat(64) }, body: "{}" }))).status, 401); });
test("dedicated runtime rejects production/test identity, credentials, TLS overrides and unverified sockets", async () => { const env: NodeJS.ProcessEnv = { NODE_ENV: "production", DEMO_SERVICE_RUNTIME: "isolated-demo-v1", DEMO_DATABASE_HOST: "ep-demo-only.c-3.ap-southeast-1.aws.neon.tech", DEMO_DATABASE_URL: "postgresql://commercehub_demo_runtime:private@ep-demo-only.c-3.ap-southeast-1.aws.neon.tech/commercehub_demo?sslmode=verify-full", DEMO_STOREFRONT_ORIGIN: config.storefrontOrigin, DEMO_SERVICE_ORIGIN: config.serviceOrigin, DEMO_SERVICE_SHARED_SECRET: config.sharedSecret, DEMO_SESSION_SECRET: config.sessionSecret, DEMO_RAZORPAY_KEY_ID: config.keyId, DEMO_RAZORPAY_KEY_SECRET: config.keySecret, DEMO_RAZORPAY_WEBHOOK_SECRET: config.webhookSecret }; const valid = demoRuntimeConfig(env); for (const patch of [{ DATABASE_URL: "production" }, { DEMO_RAZORPAY_KEY_ID: "rzp_live_rejected" }, { COMMERCEHUB_PAYMENTS_ENABLED: "true" }, { PGHOST: "override" }, { NODE_TLS_REJECT_UNAUTHORIZED: "0" }, { DEMO_DATABASE_URL: env.DEMO_DATABASE_URL!.replace("/commercehub_demo?", "/commercehub_production?") }, { DEMO_DATABASE_URL: env.DEMO_DATABASE_URL!.replace("/commercehub_demo?", "/commercehub_test?") }, { DEMO_DATABASE_URL: env.DEMO_DATABASE_URL!.replace("verify-full", "require") }])
    assert.throws(() => demoRuntimeConfig({ ...env, ...patch })); await assert.rejects(() => verifyDemoConnection({ query: async () => ({ rows: [] }) }, valid)); });
test("default production pricing and payment endpoints remain disabled while pure demo quote is bounded", async () => { const previous = process.env.NODE_ENV; Object.assign(process.env, { NODE_ENV: "production" }); try {
    assert.throws(() => priceCheckout(randomUUID(), [], []), /portfolio/);
    const { POST } = await import("@/app/api/payments/initiate/route");
    assert.equal((await POST(new Request("https://store.example/api/payments/initiate", { method: "POST" }))).status, 503);
    assert.throws(() => demoPricing(randomUUID(), [{ variantId: randomUUID(), quantity: 2 }], []));
}
finally {
    if (previous === undefined)
        Reflect.deleteProperty(process.env, "NODE_ENV");
    else
        Object.assign(process.env, { NODE_ENV: previous });
} });
test("demo works under production mode without enabling storefront purchases", async () => {
    const previous = process.env.NODE_ENV;
    Object.assign(process.env, { NODE_ENV: "production" });
    try {
        const s = setup(), b = s.browser();
        const { order, payment, state } = await pending(s, b);
        capture(s, payment.gatewayOrderId);
        assert.equal((await b.call("/payments/recover", { orderId: order.id })).status, 200);
        assert.equal(s.orders.variants.get(state.products[0].variantId)!.inventory!.quantity, 2);
        assert.throws(() => priceCheckout(randomUUID(), [], []), /portfolio/);
    }
    finally {
        if (previous === undefined)
            Reflect.deleteProperty(process.env, "NODE_ENV");
        else
            Object.assign(process.env, { NODE_ENV: previous });
    }
});
test("canonical Host supports Next internal URLs and rejects host/forwarded-header confusion", async () => {
    const s = setup();
    const make = (host: string) => new Request("http://localhost:3840/api/demo/session", { method: "POST", headers: { Host: host, Origin: config.storefrontOrigin, "Content-Type": "application/json", "x-forwarded-host": "evil.example" }, body: "{}" });
    assert.equal((await proxyDemo(make("store.example"), "/session", s.proxyConfig, s.transport)).status, 200);
    assert.equal((await proxyDemo(make("evil.example"), "/session", s.proxyConfig, s.transport)).status, 403);
    assert.equal((await s.browser().call("/session", {}, undefined, { "Sec-Fetch-Site": "same-site" })).status, 403);
});
