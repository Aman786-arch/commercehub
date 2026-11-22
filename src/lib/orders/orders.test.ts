import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkoutInput, shippingAddress, assertCustomerTransition, OrderError } from "./policy";
import { priceCheckout } from "./pricing";
import { checkoutData, createPendingOrder, cancelPendingOrder, ownedOrder } from "./service";
import { MemoryOrderStore, shippingFixture } from "./test-store";
import { variantId, otherVariantId } from "@/lib/cart/test-store";
import { handleOrders } from "./http";
import { authEnvironment } from "@/lib/auth/policy";

function fixture() {
  const store = new MemoryOrderStore(); store.carts.set("a", [{ variantId, quantity: 2 }]);
  const quote = () => priceCheckout("a", store.carts.get("a")!, [...store.variants.values()]);
  const input = () => checkoutInput({ idempotencyKey: randomUUID(), quoteHash: quote().quoteHash, shipping: shippingFixture, contactEmail: " Buyer@Example.test ", contactPhone: "+12025550123", saveAddress: false });
  return { store, quote, input };
}
test("checkout prices come only from the server, preserve INR paise, and produce a stable ordered quote", () => {
  const { store, quote } = fixture(); const first = quote();
  assert.equal(first.currency, "INR"); assert.equal(first.subtotalMinor, 25800); assert.equal(first.totalMinor, 25800); assert.equal(first.shippingMinor, 0); assert.equal(first.taxMinor, 0);
  assert.equal(first.items[0].sku, "CH-FIXTURE-INR"); assert.equal(first.items[0].productName, "Fixture Headphones");
  assert.deepEqual(first, quote()); assert.notEqual(first.quoteHash, priceCheckout("b", store.carts.get("a")!, [...store.variants.values()]).quoteHash);
});
test("new checkout rejects legacy USD without FX conversion and retains exact INR paise", () => {
  const { store, quote } = fixture();
  const variant = structuredClone(store.variants.get(variantId)!); variant.id = otherVariantId; variant.currency = "USD";
  store.variants.set(otherVariantId, variant); store.carts.get("a")!.push({ variantId: otherVariantId, quantity: 1 });
  assert.throws(quote, /INR/);
  assert.throws(() => priceCheckout("a", [{ variantId: otherVariantId, quantity: 1 }], [variant]), /INR/);
  variant.currency = "INR"; variant.priceMinor = 129900;
  const single = priceCheckout("a", [{ variantId: otherVariantId, quantity: 2 }], [variant]);
  assert.equal(single.totalMinor, 259800); assert.equal(single.currency, "INR");
});

test("stock validation rejects missing/inactive/draft variants, insufficient inventory and empty carts without clipping", () => {
  for (const change of ["missing", "inactive", "draft", "archived", "zero", "insufficient", "no-inventory"]) {
    const { store, quote } = fixture(); const variant = store.variants.get(variantId)!;
    if (change === "missing") store.variants.clear(); if (change === "inactive") variant.isActive = false;
    if (change === "draft") variant.product.status = "DRAFT"; if (change === "archived") variant.product.status = "ARCHIVED";
    if (change === "zero") variant.inventory!.quantity = 0; if (change === "insufficient") variant.inventory!.quantity = 1; if (change === "no-inventory") variant.inventory = null;
    assert.throws(quote, /unavailable|stock/);
  }
  assert.throws(() => priceCheckout("a", [], []), /empty/);
});
test("pricing rejects integer overflow, duplicate variants and invalid quantities", () => {
  const { store } = fixture(); const variant = store.variants.get(variantId)!; variant.priceMinor = 2_147_483_647;
  assert.throws(() => priceCheckout("a", [{ variantId, quantity: 2 }], [variant]), /amount limit/);
  for (const quantity of [0, -1, 100, 1.5]) assert.throws(() => priceCheckout("a", [{ variantId, quantity }], [variant]));
  assert.throws(() => priceCheckout("a", [{ variantId, quantity: 1 }, { variantId, quantity: 1 }], [variant]), /refreshed/);
});
test("address/contact validation normalizes fields and rejects unsafe, unsupported or injected values", () => {
  const { input } = fixture(); const valid = input(); assert.equal(valid.contactEmail, "buyer@example.test"); assert.equal(valid.shipping!.country, "US");
  for (const bad of [{ fullName: "a" }, { line1: "" }, { city: "bad\ncity" }, { postalCode: "not-a-zip" }, { country: "ZZ" }, { userId: "a" }]) assert.throws(() => shippingAddress({ ...shippingFixture, ...bad }));
  for (const bad of [{ contactEmail: "bad" }, { contactPhone: "202 555 0123" }, { shipping: { ...shippingFixture, postalCode: "000" } }, { totalMinor: 1 }, { currency: "USD" }, { userId: "b" }, { status: "PAID" }, { paymentVerifiedAt: new Date().toISOString() }]) assert.throws(() => checkoutInput({ ...valid, ...bad }));
});
test("creation is pending-only, snapshots product/address/contact data and never changes cart/inventory", async () => {
  const { store, input } = fixture(); const beforeCart = structuredClone(store.carts); const beforeVariants = structuredClone(store.variants);
  const order = await createPendingOrder(store, "a", input());
  assert.equal(order.status, "PENDING_PAYMENT"); assert.equal(order.version, 0); assert.equal(order.totalMinor, 25800);
  assert.deepEqual(store.carts, beforeCart); assert.deepEqual(store.variants, beforeVariants);
  store.variants.get(variantId)!.product.name = "Changed catalog name"; store.variants.get(variantId)!.priceMinor = 1;
  const snapshot = await ownedOrder(store, "a", order.id); assert.equal(snapshot.items[0].productName, "Fixture Headphones"); assert.equal(snapshot.items[0].unitPriceMinor, 12900);
  snapshot.shipping.line1 = "Changed DTO"; assert.equal((await ownedOrder(store, "a", order.id)).shipping.line1, shippingFixture.line1);
});
test("same idempotency key returns original order even after stock, prices or cart change", async () => {
  const { store, input } = fixture(); const body = input(); const first = await createPendingOrder(store, "a", body);
  store.carts.set("a", []); store.variants.get(variantId)!.inventory!.quantity = 0;
  assert.deepEqual(await createPendingOrder(store, "a", body), first); assert.equal(store.orders.size, 1);
  await assert.rejects(() => createPendingOrder(store, "a", { ...body, contactPhone: "+12025550124" }), error => error instanceof OrderError && error.status === 409);
});
test("concurrent identical requests create one order and save one address", async () => {
  const { store, input } = fixture(); const body = { ...input(), saveAddress: true };
  const orders = await Promise.all(Array.from({ length: 12 }, () => createPendingOrder(store, "a", body)));
  assert.equal(new Set(orders.map(order => order.id)).size, 1); assert.equal(store.orders.size, 1); assert.equal(store.saved.size, 1);
});
test("different keys cannot create duplicate active orders for the same cart snapshot", async () => {
  const { store, input } = fixture(); const results = await Promise.allSettled(Array.from({ length: 8 }, () => createPendingOrder(store, "a", input())));
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1); assert.equal(store.orders.size, 1);
});
test("same key is scoped to the owner and orders/addresses/history never cross accounts", async () => {
  const { store, input } = fixture(); const body = input(); const a = await createPendingOrder(store, "a", { ...body, saveAddress: true });
  await assert.rejects(() => ownedOrder(store, "b", a.id), error => error instanceof OrderError && error.status === 404);
  await assert.rejects(() => cancelPendingOrder(store, "b", a.id), error => error instanceof OrderError && error.status === 404);
  assert.deepEqual((await store.history("b")).orders, []);
  store.carts.set("b", [{ variantId, quantity: 2 }]); const bQuote = priceCheckout("b", store.carts.get("b")!, [...store.variants.values()]);
  const bBody = { ...body, quoteHash: bQuote.quoteHash, addressId: [...store.saved.keys()][0], shipping: undefined };
  await assert.rejects(() => createPendingOrder(store, "b", bBody), /address not found/);
  const b = await createPendingOrder(store, "b", { ...body, quoteHash: bQuote.quoteHash }); assert.notEqual(b.id, a.id);
  await assert.rejects(() => store.history("b", a.id), /not found/);
});
test("saved address edits do not change immutable shipping snapshots", async () => {
  const { store, input } = fixture(); const id = randomUUID(); store.saved.set(id, { owner: "a", address: { id, ...shippingFixture } });
  const base = input(); delete base.shipping; const order = await createPendingOrder(store, "a", { ...base, addressId: id });
  store.saved.get(id)!.address.city = "Changed city"; assert.equal((await ownedOrder(store, "a", order.id)).shipping.city, "Example City");
});
test("changed quote/stock or failed commit leaves no order or saved address", async () => {
  const { store, input } = fixture(); const body = { ...input(), saveAddress: true }; store.variants.get(variantId)!.priceMinor++;
  await assert.rejects(() => createPendingOrder(store, "a", body), /prices changed/); assert.equal(store.orders.size, 0); assert.equal(store.saved.size, 0);
  const fresh = { ...input(), saveAddress: true }; store.failCommit = true;
  await assert.rejects(() => createPendingOrder(store, "a", fresh)); assert.equal(store.orders.size, 0); assert.equal(store.saved.size, 0);
  store.failCommit = false; assert.equal((await createPendingOrder(store, "a", fresh)).status, "PENDING_PAYMENT");
});
test("pending cancellation is idempotent, releases duplicate guard and leaves purchased items untouched", async () => {
  const { store, input } = fixture(); const original = await createPendingOrder(store, "a", input()); const cart = structuredClone(store.carts);
  const cancelled = await cancelPendingOrder(store, "a", original.id); assert.equal(cancelled.status, "CANCELLED"); assert.equal(cancelled.version, 1);
  assert.deepEqual(await cancelPendingOrder(store, "a", original.id), cancelled); assert.deepEqual(store.carts, cart);
  assert.notEqual((await createPendingOrder(store, "a", input())).id, original.id);
});
test("customers cannot mark pending orders paid/fulfilled or cancel paid/fulfilled orders", () => {
  assert.doesNotThrow(() => assertCustomerTransition("PENDING_PAYMENT", "CANCELLED"));
  for (const from of ["PENDING_PAYMENT", "PAID", "CANCELLED", "FULFILLED"] as const) for (const to of ["PENDING_PAYMENT", "PAID", "FULFILLED"] as const) assert.throws(() => assertCustomerTransition(from, to));
  assert.throws(() => assertCustomerTransition("PAID", "CANCELLED")); assert.throws(() => assertCustomerTransition("FULFILLED", "CANCELLED"));
});
test("pending expiry never silently clears the cart, charges money or rewrites an existing request", async () => {
  const { store, input } = fixture(); const body = input(); const order = await createPendingOrder(store, "a", body);
  store.orders.get(order.id)!.stored.dto.expiresAt = new Date(0).toISOString();
  const retry = await createPendingOrder(store, "a", body); assert.equal(retry.status, "PENDING_PAYMENT"); assert.equal(retry.expiresAt, new Date(0).toISOString()); assert.equal(store.carts.get("a")![0].quantity, 2);
});

test("expired pending orders remain owned, cancel idempotently, and allow a fresh checkout", async () => {
  const { store, input } = fixture(); const body = input();
  const original = await createPendingOrder(store, "a", body);
  store.orders.get(original.id)!.stored.dto.expiresAt = new Date(0).toISOString();
  const cart = structuredClone(store.carts); const variants = structuredClone(store.variants);
  await assert.rejects(() => cancelPendingOrder(store, "b", original.id), error => error instanceof OrderError && error.status === 404);
  await assert.rejects(() => createPendingOrder(store, "a", input()), error => error instanceof OrderError && error.status === 409);
  const cancelled = await cancelPendingOrder(store, "a", original.id);
  assert.equal(cancelled.status, "CANCELLED"); assert.equal(cancelled.version, 1);
  assert.equal(cancelled.expiresAt, new Date(0).toISOString());
  assert.deepEqual(await cancelPendingOrder(store, "a", original.id), cancelled);
  assert.deepEqual(await createPendingOrder(store, "a", body), cancelled);
  const fresh = await createPendingOrder(store, "a", input());
  assert.notEqual(fresh.id, original.id); assert.equal(fresh.status, "PENDING_PAYMENT");
  assert(Date.parse(fresh.expiresAt) > Date.now()); assert.equal(store.orders.size, 2);
  assert.deepEqual(store.carts, cart); assert.deepEqual(store.variants, variants);
});

test("migration payment deadline contract uses wall-clock time and strict pre-expiry verification", () => {
  // Offline source contract only; actual trigger behavior is tested by the isolated PostgreSQL runner.
  const sql = readFileSync(resolve("prisma/migrations/20261118010000_checkout_orders/migration.sql"), "utf8");
  const paidBranch = sql.split('ELSIF OLD."status" = \'PENDING_PAYMENT\' AND NEW."status" = \'PAID\' THEN')[1]?.split('ELSIF OLD."status" = \'PAID\'')[0];
  assert(paidBranch);
  assert.match(paidBranch, /IF NEW\."paymentVerifiedAt" >= OLD\."expiresAt" OR clock_timestamp\(\) >= OLD\."expiresAt" THEN/);
  assert.doesNotMatch(paidBranch, /CURRENT_TIMESTAMP|transaction_timestamp\(/);
  assert.match(paidBranch, /RAISE EXCEPTION 'Expired order cannot accept payment' USING ERRCODE = '23514'/);
});
test("empty/unavailable checkout returns an actionable issue and owned addresses, no mock prices", async () => {
  const { store } = fixture(); store.carts.set("a", []);
  const data = await checkoutData(store, "a", "fixture@example.test"); assert.equal(data.quote, null); assert.match(data.issue!, /empty/);
});

function httpFixture() {
  const base = fixture(); let allowed = true; let down = false;
  const config = authEnvironment({ NODE_ENV: process.env.NODE_ENV === "production" ? "production" : "development", BETTER_AUTH_URL: process.env.NODE_ENV === "production" ? "https://shop.example.test" : "http://localhost:3000", BETTER_AUTH_SECRET: randomBytes(48).toString("base64url") });
  const deps = { config: () => config, store: base.store, consume: async () => ({ allowed, retryAfter: allowed ? null : 60 }), customer: async (headers: Headers) => { if (down) throw new Error("Private connection secret"); const owner = headers.get("cookie"); return ["a", "b"].includes(owner ?? "") ? { id: owner!, name: "Fixture", email: "fixture@example.test", emailVerified: true, sessionId: `session-${owner}` } : null; } };
  const send = (path: string, value?: unknown, owner?: string, extra?: Record<string, string>) => handleOrders(new Request(`${config.origin}${path}`, { method: value === undefined ? "GET" : "POST", headers: { Origin: config.origin, "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...(owner ? { Cookie: owner, "X-Checkout-Session": `session-${owner}` } : {}), ...extra }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) }), deps);
  return { ...base, send, config, deps, throttle: () => { allowed = false; }, outage: () => { down = true; } };
}
test("order/checkout HTTP independently authorize all reads/writes and reject stale session headers", async () => {
  const { send, input } = httpFixture();
  assert.equal((await send("/api/checkout")).status, 401); assert.equal((await send("/api/checkout", input())).status, 401);
  assert.equal((await send("/api/orders")).status, 401); assert.equal((await send("/api/checkout", undefined, "a", { "X-Checkout-Session": "session-b" })).status, 409);
});
test("HTTP ownership, cancellation, cursor isolation and public data minimization are enforced", async () => {
  const { send, input } = httpFixture(); const created = await send("/api/checkout", input(), "a"); assert.equal(created.status, 200); const { order } = await created.json();
  assert.equal((await send(`/api/orders/${order.id}`, undefined, "b")).status, 404); assert.equal((await send(`/api/orders/${randomUUID()}`, undefined, "b")).status, 404);
  assert.equal((await send(`/api/orders/${order.id}`, { action: "cancel" }, "b")).status, 404);
  assert.equal((await send(`/api/orders?cursor=${order.id}`, undefined, "b")).status, 404);
  const history = await send("/api/orders", undefined, "a"); assert.match(history.headers.get("cache-control")!, /no-store/); assert.equal(history.headers.get("access-control-allow-origin"), null);
  const payload = await history.json(); assert.equal(payload.orders[0].id, order.id); assert(!JSON.stringify(payload).includes("contactEmail")); assert(!JSON.stringify(payload).includes("requestHash"));
  assert.equal((await send(`/api/orders/${order.id}`, { action: "paid", paymentVerified: true }, "a")).status, 400);
});
test("CSRF checks reject foreign/sibling/missing origins and form posts before any order write", async () => {
  const { send, input, store } = httpFixture();
  const cases: Record<string, string>[] = [{ Origin: "https://evil.example" }, { Origin: "" }, { "Sec-Fetch-Site": "cross-site" }, { "Sec-Fetch-Site": "same-site" }, { "Content-Type": "application/x-www-form-urlencoded" }];
  for (const extra of cases) assert.equal((await send("/api/checkout", input(), "a", extra)).status, 403);
  assert.equal(store.orders.size, 0);
});
test("throttling, outages and missing tables fail closed without exposing private errors", async () => {
  const a = httpFixture(); a.throttle(); const limited = await a.send("/api/checkout", a.input(), "a"); assert.equal(limited.status, 429); assert(limited.headers.has("retry-after"));
  const b = httpFixture(); b.outage(); const down = await b.send("/api/orders", undefined, "a"); assert.equal(down.status, 503); assert(!JSON.stringify(await down.json()).includes("secret"));
  const c = httpFixture(); c.store.failCommit = true; assert.equal((await c.send("/api/checkout", c.input(), "a")).status, 503); assert.equal(c.store.orders.size, 0);
});
test("malformed and streamed oversized payloads are rejected without writes", async () => {
  const { deps, config, store } = httpFixture();
  for (const body of ["{", "x".repeat(9000)]) { const response = await handleOrders(new Request(`${config.origin}/api/checkout`, { method: "POST", headers: { Origin: config.origin, "Content-Type": "application/json", Cookie: "a", "X-Checkout-Session": "session-a" }, body }), deps); assert([400, 413].includes(response.status)); }
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(5000)); controller.enqueue(new Uint8Array(5000)); controller.close(); } });
  const response = await handleOrders(new Request(`${config.origin}/api/checkout`, { method: "POST", headers: { Origin: config.origin, "Content-Type": "application/json", Cookie: "a", "X-Checkout-Session": "session-a" }, body: stream, duplex: "half" } as RequestInit), deps);
  assert.equal(response.status, 413); assert.equal(store.orders.size, 0);
});

test("historical USD order reads and idempotency replay preserve all snapshot values after INR cutover", async () => {
  const { store, input } = fixture();
  const body = input(); const created = await createPendingOrder(store, "a", body);
  // Model an immutable row written before the cutover, not a new USD checkout.
  const record = store.orders.get(created.id)!;
  record.stored.dto.currency = "USD";
  for (const item of record.stored.dto.items) item.currency = "USD";
  record.stored.dto.pricingPolicyVersion = "foundation-preview-v1";
  const before = structuredClone(record.stored.dto);
  store.carts.clear();
  assert.deepEqual(await ownedOrder(store, "a", created.id), before);
  assert.deepEqual(await createPendingOrder(store, "a", body), before);
  assert.equal((await store.history("a")).orders[0].currency, "USD");
  assert.deepEqual(record.stored.dto, before);
});
