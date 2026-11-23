import { randomBytes } from "node:crypto";
import type { CartStore } from "@/lib/cart/service";
import { cartOperation } from "@/lib/cart/service";
import { calculateAvailableStock, mapCart } from "@/lib/cart/mapper";
import type { OrderStore } from "@/lib/orders/service";
import { cancelPendingOrder, checkoutData, createPendingOrder, ownedOrder } from "@/lib/orders/service";
import { calculateCheckoutQuote, type CheckoutVariant } from "@/lib/orders/pricing";
import { CartError } from "@/lib/cart/policy";
import { OrderError } from "@/lib/orders/policy";
import { initiatePayment, type PaymentAttempt, type PaymentGateway, type PaymentStore } from "@/lib/payments/service";
import { verifyAndSettleCheckout, type StoredPayment } from "@/lib/payments/checkout-verification";
import { processPaymentWebhook, WebhookError, type WebhookOrder } from "@/lib/payments/webhook";
import { verifyCapturedPayment } from "@/lib/payments/verification";
import { verifyWebhookSignature } from "@/lib/payments/signature";
import { settleWithExpiryRecovery, type SettlementRecoveryDependencies } from "@/lib/payments/settlement-recovery";
import type { RazorpayPayment } from "@/lib/payments/razorpay";
import type { CartInputItem } from "@/types/cart";
import { allowedDemoRoute, DEMO_MAX_MINOR, type DemoProduct } from "./contracts";
import { boundedBody, demoJson, DemoError, digest, equal, mac, objectBody, signature, uuid } from "./security";
export type ServiceSession = {
    id: string;
    userId: string;
    expiresAt: Date;
};
export interface DemoRepository {
    session(hash: string): Promise<ServiceSession | null>;
    createSession(hash: string): Promise<ServiceSession>;
    revokeSession(id: string): Promise<void>;
    consume(key: string, maximum: number, seconds: number): Promise<boolean>;
    claimNonce(hash: string): Promise<boolean>;
    catalog(owner: string): Promise<DemoProduct[]>;
    cart: CartStore;
    orders: OrderStore;
    payments: PaymentStore;
    stored(owner: string, orderId: string): Promise<StoredPayment | null>;
    attempt(owner: string, orderId: string): Promise<PaymentAttempt | null>;
    webhookOrder(gatewayId: string): Promise<WebhookOrder | null>;
    settlement: SettlementRecoveryDependencies;
}
export type DemoGateway = PaymentGateway & {
    payment(id: string): Promise<RazorpayPayment>;
    orderPayments(id: string): Promise<RazorpayPayment[]>;
};
export type DemoServiceConfig = {
    storefrontOrigin: string;
    serviceOrigin: string;
    sharedSecret: string;
    sessionSecret: string;
    keyId: string;
    keySecret: string;
    webhookSecret: string;
};
export function demoPricing(owner: string, items: CartInputItem[], variants: CheckoutVariant[]) {
    if (items.length > 3 || items.some(i => i.quantity !== 1))
        throw new DemoError("Choose at most one of each demo object.", 409);
    const quote = calculateCheckoutQuote(owner, items, variants);
    if (quote.currency !== "INR" || quote.totalMinor < 100 || quote.totalMinor > DEMO_MAX_MINOR)
        throw new DemoError("This bag exceeds the demo limit.", 409);
    return quote;
}
export function createDemoService(config: DemoServiceConfig, repo: DemoRepository, gateway: DemoGateway) {
    if (!config.keyId.startsWith("rzp_test_") || [config.sharedSecret, config.sessionSecret, config.webhookSecret].some(s => s.length < 32) || !config.keySecret)
        throw new Error("Invalid isolated demo service configuration.");
    const settle = (capture: Parameters<typeof settleWithExpiryRecovery>[0]) => settleWithExpiryRecovery(capture, repo.settlement);
    const csrf = (token: string) => mac(config.sessionSecret, "csrf:" + token);
    const tokenHash = (token: string) => mac(config.sessionSecret, "session:" + token);
    const cartPolicy = { stock: calculateAvailableStock, map: (items: CartInputItem[], variants: Parameters<typeof mapCart>[1]) => mapCart(items, variants, calculateAvailableStock) };
    const limit = async (key: string, max: number, seconds = 60) => { if (!await repo.consume(digest(key), max, seconds))
        throw new DemoError("The demo is busy. Please try again shortly.", 429); };
    return async function handle(request: Request): Promise<Response> {
        try {
            const url = new URL(request.url), path = url.pathname;
            if (url.origin !== config.serviceOrigin || url.search)
                throw new DemoError("Not found.", 404);
            if (path === "/webhooks/razorpay" && request.method === "POST") {
                const raw = Buffer.from(await boundedBody(request, 65536)), sig = request.headers.get("x-razorpay-signature") ?? "";
                if (!verifyWebhookSignature(raw, sig, config.webhookSecret))
                    throw new DemoError("Invalid signature.", 401);
                await limit("webhook", 120);
                const result = await processPaymentWebhook(raw, sig, { webhookSecret: config.webhookSecret, loadOrder: id => repo.webhookOrder(id), fetchPayment: id => gateway.payment(id), settle });
                return demoJson({ received: true, status: result });
            }
            if (!allowedDemoRoute(path, request.method))
                throw new DemoError("Not found.", 404);
            const raw = await boundedBody(request), h = request.headers;
            if (!/^\d{13}$/.test(h.get("x-demo-time") ?? "") || Math.abs(Date.now() - Number(h.get("x-demo-time"))) > 30000 || !uuid(h.get("x-demo-nonce")) || h.get("x-demo-origin") !== config.storefrontOrigin || !equal(h.get("x-demo-signature") ?? "", signature(config.sharedSecret, request.method, path, raw, h)))
                throw new DemoError("Service authentication required.", 401);
            await limit("service", 300);
            if (!await repo.claimNonce(digest(h.get("x-demo-nonce")!)))
                throw new DemoError("Request already used.", 409);
            const token = h.get("x-demo-session") ?? "";
            if (token && !/^[a-f0-9]{64}$/.test(token))
                throw new DemoError("Invalid session.", 401);
            const session = token ? await repo.session(tokenHash(token)) : null;
            if (request.method !== "GET" && session && !equal(h.get("x-demo-csrf") ?? "", csrf(token)))
                throw new DemoError("Refresh your demo session.", 403);
            if (path === "/session") {
                if (request.method === "DELETE") {
                    objectBody(raw, []);
                    if (session)
                        await repo.revokeSession(session.id);
                    return demoJson({ ok: true });
                }
                if (request.method === "POST") {
                    objectBody(raw, []);
                    if (session)
                        return demoJson({ session: { id: session.id, csrfToken: csrf(token), expiresAt: session.expiresAt.toISOString() }, products: await repo.catalog(session.userId) });
                    await limit("session-create-minute", 10);
                    await limit("session-create-day", 500, 86400);
                    const fresh = randomBytes(32).toString("hex"), created = await repo.createSession(tokenHash(fresh));
                    return demoJson({ session: { id: created.id, csrfToken: csrf(fresh), expiresAt: created.expiresAt.toISOString() }, products: await repo.catalog(created.userId) }, 200, { "x-demo-new-session": fresh });
                }
                return demoJson({ session: session ? { id: session.id, csrfToken: csrf(token), expiresAt: session.expiresAt.toISOString() } : null, products: session ? await repo.catalog(session.userId) : [] });
            }
            if (!session)
                throw new DemoError("Start a private demo session to continue.", 401);
            await limit("session:" + session.id, 60);
            const owner = session.userId;
            if (path === "/catalog")
                return demoJson({ products: await repo.catalog(owner) });
            if (path === "/cart") {
                if (request.method === "GET")
                    return demoJson(await cartOperation(repo.cart, owner, undefined, cartPolicy));
                const input = objectBody(raw, ["type", "variantId", "quantity"]);
                if (!uuid(input.variantId) || !["set", "remove"].includes(String(input.type)) || (input.type === "set" && input.quantity !== 1) || (input.type === "remove" && input.quantity !== undefined))
                    throw new DemoError("Invalid bag request.");
                if (!(await repo.catalog(owner)).some(p => p.variantId === input.variantId))
                    throw new DemoError("Demo object not found.", 404);
                return demoJson(await cartOperation(repo.cart, owner, input.type === "set" ? { type: "set", variantId: input.variantId, quantity: 1 } : { type: "remove", variantId: input.variantId }, cartPolicy));
            }
            const email = `demo-${owner}@example.invalid`;
            if (path === "/checkout") {
                if (request.method === "GET")
                    return demoJson(await checkoutData(repo.orders, owner, email, demoPricing));
                await limit("checkout:" + owner, 10);
                const b = objectBody(raw, ["idempotencyKey", "quoteHash"]);
                if (!uuid(b.idempotencyKey) || typeof b.quoteHash !== "string" || !/^[a-f0-9]{64}$/.test(b.quoteHash))
                    throw new DemoError("Invalid checkout request.");
                const order = await createPendingOrder(repo.orders, owner, { idempotencyKey: b.idempotencyKey, quoteHash: b.quoteHash, contactEmail: email, contactPhone: "+919999999999", shipping: { fullName: "Demo Visitor", line1: "123 Demonstration Lane", line2: "Synthetic address — no delivery", city: "Bengaluru", region: "Karnataka", postalCode: "560001", country: "IN" }, saveAddress: false }, demoPricing);
                return demoJson({ order });
            }
            if (path === "/orders")
                return demoJson(await repo.orders.history(owner));
            if (path.startsWith("/orders/")) {
                const id = path.slice(8);
                if (!uuid(id))
                    throw new DemoError("Invalid order.");
                if (request.method === "POST") {
                    const b = objectBody(raw, ["action"]);
                    if (b.action !== "cancel")
                        throw new DemoError("Invalid action.");
                    await ownedOrder(repo.orders, owner, id);
                    const attempt = await repo.attempt(owner, id);
                    if (attempt) {
                        await limit("provider:" + owner, 15);
                        await limit("provider-global", 120);
                        if (!attempt.gatewayOrderId)
                            throw new DemoError("Payment state is uncertain. Recover this order first.", 409);
                        const payments = await gateway.orderPayments(attempt.gatewayOrderId);
                        if (payments.some(p => p.status !== "failed"))
                            throw new DemoError("Payment is pending or captured. Recover this order first.", 409);
                    }
                    return demoJson({ order: await cancelPendingOrder(repo.orders, owner, id) });
                }
                return demoJson({ order: await ownedOrder(repo.orders, owner, id) });
            }
            await limit("provider:" + owner, 15);
            await limit("provider-global", 120);
            const b = objectBody(raw, path.endsWith("/verify") ? ["commerceOrderId", "gatewayPaymentId", "signature"] : ["orderId"]);
            const orderId = path.endsWith("/verify") ? b.commerceOrderId : b.orderId;
            if (!uuid(orderId))
                throw new DemoError("Invalid order.");
            const order = await ownedOrder(repo.orders, owner, orderId); // Ownership before any provider request.
            if (order.currency !== "INR" || order.totalMinor > DEMO_MAX_MINOR)
                throw new DemoError("Invalid demo order.", 409);
            if (path === "/payments/initiate") {
                const result = await initiatePayment(repo.payments, gateway, owner, orderId);
                if (result.status !== "READY")
                    return demoJson({ status: result.status }, 202);
                // Reloads/history must not reopen Checkout while a prior payment may still settle.
                if ((await gateway.orderPayments(result.gatewayOrderId)).some(p => p.status !== "failed"))
                    return demoJson({ status: "PENDING_RECONCILIATION" }, 202);
                const current = await ownedOrder(repo.orders, owner, orderId);
                if (current.status !== "PENDING_PAYMENT" || Date.parse(current.expiresAt) <= Date.now())
                    throw new DemoError("This demo order is no longer payable.", 409);
                return demoJson({ ...result, keyId: config.keyId, amountMinor: current.totalMinor, currency: "INR" });
            }
            if (path === "/payments/verify") {
                if (typeof b.gatewayPaymentId !== "string" || !/^pay_[A-Za-z0-9]{1,96}$/.test(b.gatewayPaymentId) || typeof b.signature !== "string" || !/^[a-f0-9]{64}$/i.test(b.signature))
                    throw new DemoError("Invalid payment verification.");
                return demoJson({ status: await verifyAndSettleCheckout({ userId: owner, commerceOrderId: orderId, gatewayPaymentId: b.gatewayPaymentId, signature: b.signature }, { keySecret: config.keySecret, loadPayment: (user, id) => repo.stored(user, id), fetchPayment: id => gateway.payment(id), settle }) });
            }
            let stored = await repo.stored(owner, orderId);
            if (!stored) {
                const attempt = await repo.attempt(owner, orderId);
                if (attempt?.status === "INITIATING" && !attempt.gatewayOrderId && gateway.findOrder) {
                    const found = await gateway.findOrder(attempt.id);
                    if (found && found.amount === order.totalMinor && found.currency === "INR")
                        await repo.payments.markReady(attempt.id, found.id, found.status === "paid" ? "VERIFICATION_PENDING" : "READY");
                    stored = await repo.stored(owner, orderId);
                }
            }
            if (!stored)
                throw new DemoError("No captured payment found. Do not pay again while the result is uncertain.", 409);
            const payments = await gateway.orderPayments(stored.gatewayOrderId);
            const captures = payments.filter(p => p.status === "captured" && p.captured === true);
            if (!captures.length && payments.length > 0 && payments.every(p => p.status === "failed") && order.status === "PENDING_PAYMENT" && Date.parse(order.expiresAt) > Date.now())
                return demoJson({ status: "UNPAID", retryAllowed: true });
            if (captures.length !== 1)
                throw new DemoError("Payment is pending. Check this order again before retrying.", 409);
            const payment = await gateway.payment(captures[0].id);
            if (!verifyCapturedPayment({ ...stored, gatewayPaymentId: payment.id }, payment).verified)
                throw new DemoError("Payment needs review.", 409);
            return demoJson({ status: await settle({ ...stored, gatewayPaymentId: payment.id }) });
        }
        catch (error) {
            if (error instanceof DemoError || error instanceof OrderError || error instanceof CartError || error instanceof WebhookError)
                return demoJson({ error: error.message }, error.status, error.status === 429 ? { "Retry-After": "60" } : undefined);
            if (error instanceof Error && error.message === "INVALID_PAYMENT_SIGNATURE")
                return demoJson({ error: "Invalid payment signature." }, 401);
            if (error instanceof Error && ["PAYMENT_NOT_FOUND", "PAYMENT_ORDER_UNAVAILABLE"].includes(error.message))
                return demoJson({ error: "Order unavailable." }, 409);
            return demoJson({ error: "Demo temporarily unavailable. Check your order before retrying payment." }, 503);
        }
    };
}
