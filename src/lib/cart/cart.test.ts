import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createCustomerAuth } from "@/lib/auth/factory";
import { authEnvironment, publicCustomer } from "@/lib/auth/policy";
import { handleCustomerAuth } from "@/lib/auth/http";
import { cartOperation } from "./service";
import { availableStock, mapCart } from "./mapper";
import { parseCartAction, CartError } from "./policy";
import { handleCart } from "./http";
import { confirmGuestMerge, editGuest, GUEST_CART_KEY, readGuest, writeGuest, type GuestStorage } from "./guest";
import { MemoryCartStore, mergeId, otherVariantId, variantFixture, variantId } from "./test-store";

function storageFixture(): GuestStorage {
  const values = new Map<string, string>();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); }, removeItem: key => { values.delete(key); } };
}
const add = (quantity = 1) => ({ type: "add" as const, variantId, quantity });
const transfer = (quantity = 2) => ({ type: "merge" as const, mergeId, items: [{ variantId, quantity }] });

test("guest references persist across reloads, without identity, metadata, prices or tokens", () => {
  const storage = storageFixture();
  const batch = editGuest(readGuest(storage, () => mergeId), add(2));
  writeGuest(storage, { ...batch, user: "forged", priceMinor: 1, token: "not-a-real-token" } as typeof batch);
  assert.deepEqual(readGuest(storage, randomUUID), batch);
  const persisted = JSON.parse(storage.getItem(GUEST_CART_KEY)!);
  assert.deepEqual(Object.keys(persisted).sort(), ["id", "items", "pending", "version"]);
  assert.deepEqual(persisted.items, [{ variantId, quantity: 2 }]);
});

test("guest add, set, remove and duplicate normalization enforce quantity/line limits", () => {
  const storage = storageFixture(); let batch = readGuest(storage, () => mergeId);
  batch = editGuest(batch, add(2)); batch = editGuest(batch, add(3));
  assert.equal(batch.items[0].quantity, 5);
  batch = editGuest(batch, { type: "set", variantId, quantity: 99 });
  batch = editGuest(batch, add(1)); assert.equal(batch.items[0].quantity, 99);
  batch = editGuest(batch, { type: "remove", variantId }); assert.deepEqual(batch.items, []);
  const normalized = parseCartAction({ type: "merge", mergeId, items: [{ variantId, quantity: 2 }, { variantId: variantId.toUpperCase(), quantity: 3 }] });
  assert(normalized.type === "merge"); assert.deepEqual(normalized.items, [{ variantId, quantity: 5 }]);
});

test("tampered, oversized and legacy guest storage cannot inject prices or unsafe quantities", () => {
  const storage = storageFixture();
  for (const raw of ["bad-json", "x".repeat(21_000), JSON.stringify({ version: 1, id: mergeId, pending: false, items: [{ variantId, quantity: -1 }] }), JSON.stringify({ version: 1, id: mergeId, pending: false, items: [{ variantId, quantity: 1, priceMinor: 1 }] })]) {
    storage.setItem(GUEST_CART_KEY, raw); assert.deepEqual(readGuest(storage, () => mergeId).items, []);
  }
});

test("pending guest merges remain immutable until a matching successful acknowledgement", () => {
  const storage = storageFixture(); const batch = { ...editGuest(readGuest(storage, () => mergeId), add()), pending: true };
  writeGuest(storage, batch);
  assert.throws(() => editGuest(readGuest(storage, randomUUID), add()), /awaiting confirmation/);
  assert.equal(confirmGuestMerge(storage, randomUUID()), false); assert(storage.getItem(GUEST_CART_KEY));
  assert.equal(confirmGuestMerge(storage, mergeId), true); assert.equal(storage.getItem(GUEST_CART_KEY), null);
});

test("authenticated items persist across reads and new sessions with the same owner", async () => {
  const store = new MemoryCartStore();
  await cartOperation(store, "customer-a", add(2));
  const first = await cartOperation(store, "customer-a"); const nextSession = await cartOperation(store, "customer-a");
  assert.deepEqual(first, nextSession); assert.equal(first.cart.items[0].quantity, 2);
  assert.equal(first.cart.items[0].sku, "CH-FIXTURE-INR"); assert.equal(first.cart.items[0].priceMinor, 12900);
  assert.deepEqual(first.cart.totals, [{ currency: "INR", minor: 25800 }]);
});

test("add/set/remove use current server inventory and prices without reserving stock", async () => {
  const store = new MemoryCartStore();
  await cartOperation(store, "a", add(2));
  await cartOperation(store, "a", { type: "set", variantId, quantity: 5 });
  store.variants.get(variantId)!.priceMinor = 13000;
  const changed = await cartOperation(store, "a");
  assert.equal(changed.cart.totals[0].minor, 65000); assert.equal(store.variants.get(variantId)!.inventory!.quantity, 10);
  await cartOperation(store, "a", { type: "remove", variantId });
  assert.deepEqual((await cartOperation(store, "a")).cart.items, []);
});

test("merge sums matching variants, clamps stock, and is idempotent after lost responses", async () => {
  const store = new MemoryCartStore(); await cartOperation(store, "a", add(2));
  const first = await cartOperation(store, "a", transfer(9));
  assert.equal(first.cart.items[0].quantity, 10); assert.equal(first.guestConsumed, true); assert.match(first.notice!, /reduced/);
  const retry = await cartOperation(store, "a", transfer(9));
  assert.equal(retry.cart.items[0].quantity, 10); assert.equal(store.receipts.size, 1);
});

test("a replayed guest batch cannot populate or expose another customer's cart", async () => {
  const store = new MemoryCartStore(); await cartOperation(store, "a", transfer(2));
  const other = await cartOperation(store, "b", transfer(2));
  assert.equal(other.guestConsumed, true); assert.deepEqual(other.cart.items, []);
  await cartOperation(store, "b", add(1));
  assert.equal((await cartOperation(store, "a")).cart.items[0].quantity, 2);
  assert.equal((await cartOperation(store, "b")).cart.items[0].quantity, 1);
});

test("concurrent adds, sets and transfer retries do not duplicate lines or exceed inventory", async () => {
  const store = new MemoryCartStore();
  await Promise.all(Array.from({ length: 20 }, () => cartOperation(store, "a", add(1))));
  assert.deepEqual(store.carts.get("a"), [{ variantId, quantity: 10 }]);
  await Promise.all([cartOperation(store, "a", { type: "set", variantId, quantity: 3 }), cartOperation(store, "a", { type: "set", variantId, quantity: 4 })]);
  await Promise.all(Array.from({ length: 8 }, () => cartOperation(store, "a", transfer(2))));
  assert.equal(store.carts.get("a")![0].quantity, 6); assert.equal(store.receipts.size, 1);
});

test("failed transactions roll back both items and merge receipt, retaining guest references for retry", async () => {
  const store = new MemoryCartStore(); const storage = storageFixture();
  const batch = { ...editGuest(readGuest(storage, () => mergeId), add(2)), pending: true }; writeGuest(storage, batch);
  store.failCommit = true;
  await assert.rejects(() => cartOperation(store, "a", transfer(2)));
  assert.equal(store.carts.size, 0); assert.equal(store.receipts.size, 0); assert(storage.getItem(GUEST_CART_KEY));
  store.failCommit = false; const result = await cartOperation(store, "a", transfer(2));
  assert.equal(result.guestConsumed, true); confirmGuestMerge(storage, mergeId);
  assert.equal(storage.getItem(GUEST_CART_KEY), null); assert.equal(store.carts.get("a")![0].quantity, 2);
});

test("inactive/missing variants, draft/archived products and zero/missing stock cannot be added", async () => {
  for (const alter of [(v: ReturnType<typeof variantFixture>) => { v.isActive = false; }, (v: ReturnType<typeof variantFixture>) => { v.product.status = "DRAFT"; }, (v: ReturnType<typeof variantFixture>) => { v.product.status = "ARCHIVED"; }, (v: ReturnType<typeof variantFixture>) => { v.inventory = null; }, (v: ReturnType<typeof variantFixture>) => { v.inventory!.quantity = 0; }]) {
    const store = new MemoryCartStore(); alter(store.variants.get(variantId)!);
    await assert.rejects(() => cartOperation(store, "a", add()), error => error instanceof CartError && error.status === 409);
  }
  const store = new MemoryCartStore(); store.variants.clear(); await assert.rejects(() => cartOperation(store, "a", add()));
});

test("existing unavailable lines stay removable, hide draft metadata, and do not count toward totals", async () => {
  const store = new MemoryCartStore(); await cartOperation(store, "a", add(3));
  store.variants.get(variantId)!.product.status = "DRAFT";
  const result = await cartOperation(store, "a");
  assert.equal(result.cart.items[0].status, "unavailable"); assert.equal(result.cart.items[0].sku, "");
  assert(!JSON.stringify(result).includes("Fixture Headphones")); assert.deepEqual(result.cart.totals, []);
  await cartOperation(store, "a", { type: "remove", variantId }); assert.deepEqual(store.carts.get("a"), []);
});

test("legacy USD cart rows are unavailable, removable and excluded from INR totals", () => {
  const inr = variantFixture(); inr.inventory!.quantity = 2;
  const legacy = variantFixture(otherVariantId); legacy.currency = "USD"; legacy.priceMinor = 12900;
  const before = structuredClone(legacy);
  const result = mapCart([{ variantId, quantity: 4 }, { variantId: otherVariantId, quantity: 1 }], [inr, legacy]);
  assert.equal(result.items[0].fulfillableQuantity, 2); assert.equal(result.items[0].status, "reduced-stock");
  assert.equal(result.items[1].status, "unavailable");
  assert.deepEqual(result.totals, [{ currency: "INR", minor: 25800 }]);
  assert.deepEqual(legacy, before); assert.equal(availableStock(legacy), 0);
  assert.equal(availableStock({ ...inr, priceMinor: -1 }), 0);
});

test("cart line limit also applies to merged or new variants", async () => {
  const store = new MemoryCartStore(); store.carts.set("a", Array.from({ length: 100 }, () => ({ variantId: randomUUID(), quantity: 1 })));
  await assert.rejects(() => cartOperation(store, "a", add()), /100/);
  const result = await cartOperation(store, "a", transfer()); assert.equal(result.cart.items.length, 100); assert.match(result.notice!, /omitted/);
});

test("strict request validation rejects unsafe quantities, invalid IDs, price and ownership injection", () => {
  for (const quantity of [-1, 0, 100, 1.2, "1", null, Infinity, Number.MAX_SAFE_INTEGER]) assert.throws(() => parseCartAction({ type: "set", variantId, quantity }));
  for (const value of [{ ...add(), variantId: "bad" }, { ...add(), priceMinor: 1 }, { ...add(), userId: "b" }, { ...add(), currency: "USD" }, { ...add(), type: { toString: null } }, { type: "merge", mergeId: "bad", items: [] }, { type: "merge", mergeId, items: [] }, { type: "merge", mergeId, items: Array(101).fill({ variantId, quantity: 1 }) }]) assert.throws(() => parseCartAction(value));
});

function httpFixture() {
  const production = process.env.NODE_ENV === "production";
  const config = authEnvironment({ NODE_ENV: production ? "production" : "development", BETTER_AUTH_URL: production ? "https://shop.example.test" : "http://localhost:3000", BETTER_AUTH_SECRET: randomBytes(48).toString("base64url") });
  const store = new MemoryCartStore(); let allowed = true; let unavailable = false;
  const deps = { config: () => config, store, consume: async () => ({ allowed, retryAfter: allowed ? null : 60 }),
    customer: async (headers: Headers) => { if (unavailable) throw new Error("private connection string"); const owner = headers.get("cookie"); return owner === "a" || owner === "b" ? { id: owner, name: "Customer", email: "fixture@example.test", emailVerified: true, cartSessionId: `session-${owner}` } : null; },
    preview: async (items: Parameters<typeof mapCart>[0]) => mapCart(items, [...store.variants.values()]) };
  const send = (value?: unknown, owner?: string, extra?: Record<string, string>, preview = false) => handleCart(new Request(`${config.origin}/api/cart${preview ? "/preview" : ""}`, { method: value === undefined ? "GET" : "POST", headers: { Origin: config.origin, "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...(owner ? { Cookie: owner, "X-Cart-Session": `session-${owner}` } : {}), ...extra }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) }), deps);
  return { deps, config, store, send, throttle: () => { allowed = false; }, outage: () => { unavailable = true; } };
}

test("cart APIs independently authorize reads/writes and isolate accounts", async () => {
  const { send } = httpFixture();
  assert.equal((await send()).status, 401); assert.equal((await send(add())).status, 401);
  assert.equal((await send(add(2), "a")).status, 200);
  assert.equal((await (await send(undefined, "b")).json()).cart.items.length, 0);
  assert.equal((await send({ ...add(), userId: "a" }, "b")).status, 400);
  assert.equal((await send(add(), "b", { "X-Cart-Session": "session-a" })).status, 409);
  assert.equal((await send(undefined, "b", { "X-Cart-Session": "session-a" })).status, 409);
});

test("exact-origin CSRF rejects hostile or simple-form requests before cart mutation", async () => {
  const { send, store } = httpFixture();
  const cases: Record<string, string>[] = [{ Origin: "https://evil.example" }, { Origin: "" }, { "Sec-Fetch-Site": "cross-site" }, { "Sec-Fetch-Site": "same-site" }, { "Content-Type": "application/x-www-form-urlencoded" }];
  for (const headers of cases) assert.equal((await send(add(), "a", headers)).status, 403);
  assert.equal((await send({ items: [{ variantId, quantity: 1 }] }, undefined, { Origin: "https://evil.example" }, true)).status, 403);
  assert.equal(store.carts.size, 0);
});

test("guest previews disclose only current public product data and never an authenticated cart", async () => {
  const { send, store } = httpFixture(); await cartOperation(store, "a", add(4));
  const response = await send({ items: [{ variantId, quantity: 1 }] }, undefined, undefined, true);
  assert.equal(response.status, 200); const result = await response.json(); assert.equal(result.cart.items[0].quantity, 1);
  assert.equal(result.cart.items[0].currency, "INR"); assert(!JSON.stringify(result).includes("userId"));
  assert.match(response.headers.get("cache-control")!, /no-store/); assert.equal(response.headers.get("access-control-allow-origin"), null);
  store.variants.get(variantId)!.product.status = "DRAFT";
  assert.equal((await (await send({ items: [{ variantId, quantity: 1 }] }, undefined, undefined, true)).json()).cart.items[0].name, "Unavailable item");
});

test("write throttling and missing migrations/database outages fail closed without private details", async () => {
  const first = httpFixture(); first.throttle(); const limited = await first.send(add(), "a");
  assert.equal(limited.status, 429); assert(limited.headers.has("retry-after")); assert.equal(first.store.carts.size, 0);
  const second = httpFixture(); second.outage(); const down = await second.send(undefined, "a");
  assert.equal(down.status, 503); assert(!JSON.stringify(await down.json()).includes("private"));
  const third = httpFixture(); third.store.failCommit = true;
  assert.equal((await third.send(transfer(), "a")).status, 503); assert.equal(third.store.receipts.size, 0);
});

test("oversized/chunked and invalid JSON requests are rejected without mutation", async () => {
  const { deps, config, store } = httpFixture();
  for (const content of ["{", JSON.stringify({ ...add(), padding: "x".repeat(17_000) })]) {
    const request = new Request(`${config.origin}/api/cart`, { method: "POST", headers: { Origin: config.origin, Cookie: "a", "X-Cart-Session": "session-a", "Content-Type": "application/json" }, body: content });
    assert([400, 413].includes((await handleCart(request, deps)).status));
  }
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(9000)); controller.enqueue(new Uint8Array(9000)); controller.close(); } });
  const streamed = new Request(`${config.origin}/api/cart`, { method: "POST", headers: { Origin: config.origin, Cookie: "a", "X-Cart-Session": "session-a", "Content-Type": "application/json" }, body: stream, duplex: "half" } as RequestInit);
  assert.equal((await handleCart(streamed, deps)).status, 413);
  assert.equal(store.carts.size, 0);
});

test("real Better Auth sessions retain carts across logout/login and reject expired/revoked sessions", async () => {
  const fixture = httpFixture();
  const database: Record<string, Record<string, unknown>[]> = { user: [], account: [], session: [], verification: [] };
  const auth = createCustomerAuth(fixture.config, memoryAdapter(database), async () => ({ allowed: true, retryAfter: null }), async () => {});
  const authRequest = async (path: string, data: unknown, cookie?: string) => handleCustomerAuth(new Request(`${fixture.config.origin}/api/auth/${path}`, { method: "POST", headers: { Origin: fixture.config.origin, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(data) }), { config: () => fixture.config, consume: async () => ({ allowed: true, retryAfter: null }), handler: request => auth.handler(request) });
  const email = "cart-fixture@example.test"; const password = "A long isolated cart test passphrase 123!";
  await authRequest("sign-up/email", { name: "Cart Fixture", email, password });
  const signIn = async () => {
    const response = await authRequest("sign-in/email", { email, password }); assert.equal(response.status, 200);
    const cookie = response.headers.getSetCookie().find(value => /^(?:__Secure-)?commercehub\.session=/.test(value))!.split(";")[0];
    const session = await auth.api.getSession({ headers: new Headers({ cookie }), query: { disableCookieCache: true, disableRefresh: true } });
    assert(session); return { cookie, sessionId: session.session.id };
  };
  const deps = { ...fixture.deps, customer: async (headers: Headers) => {
    const session = await auth.api.getSession({ headers, query: { disableCookieCache: true, disableRefresh: true } });
    return session ? { ...publicCustomer(session.user), cartSessionId: session.session.id } : null;
  } };
  const cart = (identity: Awaited<ReturnType<typeof signIn>>, action?: unknown) => handleCart(new Request(`${fixture.config.origin}/api/cart`, { method: action ? "POST" : "GET", headers: { Origin: fixture.config.origin, "Content-Type": "application/json", Cookie: identity.cookie, "X-Cart-Session": identity.sessionId }, ...(action ? { body: JSON.stringify(action) } : {}) }), deps);
  const first = await signIn(); assert.equal((await cart(first, add(2))).status, 200);
  await authRequest("sign-out", {}, first.cookie); assert.equal((await cart(first)).status, 401);
  const second = await signIn(); assert.notEqual(first.sessionId, second.sessionId);
  assert.equal((await (await cart(second)).json()).cart.items[0].quantity, 2);
  assert.equal((await cart({ ...second, sessionId: first.sessionId }, add())).status, 409);
  database.session.find(row => row.id === second.sessionId)!.expiresAt = new Date(0);
  assert.equal((await cart(second)).status, 401);
  assert.equal([...fixture.store.carts.values()][0][0].quantity, 2);
});
