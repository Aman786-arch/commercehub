import assert from "node:assert/strict";
import test from "node:test";
import { handlePaymentRequest, type PaymentHttpDependencies } from "./http";
const id = "11111111-1111-4111-8111-111111111111";
function setup() {
  let calls = 0;
  const deps: PaymentHttpDependencies = {
    enabled: () => true,
    config: () => ({ origin: "https://shop.example", secret: "offline", production: true, secureCookies: true }),
    customer: async () => ({ id, name: "Offline", email: "offline@example.invalid", emailVerified: true }),
    consume: async () => ({ allowed: true, retryAfter: null }),
    initiate: async (user, order) => { assert.equal(user, id); assert.equal(order, id); calls++; return { status: "READY" }; },
    verify: async value => { assert.equal(value.userId, id); calls++; return "PAID"; },
    recover: async user => { assert.equal(user, id); calls++; return "ALREADY_SETTLED"; },
  };
  return { deps, calls: () => calls };
}
function request(body: unknown = { orderId: id }, headers: Record<string, string> = {}, url = "https://shop.example/api/payments/initiate") {
  return new Request(url, { method: "POST", headers: { origin: "https://shop.example", "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
}
test("payment endpoints fail closed before auth/provider work when disabled", async () => {
  const ctx = setup(); ctx.deps.enabled = () => false; ctx.deps.customer = async () => { throw new Error("must not run"); };
  assert.equal((await handlePaymentRequest(request(), "initiate", ctx.deps)).status, 503);
  assert.equal(ctx.calls(), 0);
});
for (const [name, headers, url] of [
  ["foreign origin", { origin: "https://evil.example" }, undefined],
  ["sibling fetch", { "sec-fetch-site": "same-site" }, undefined],
  ["forged request host", { origin: "https://evil.example" }, "https://evil.example/api/payments/initiate"],
] as const) test(`payment CSRF rejects ${name}`, async () => {
  const ctx = setup(); assert.equal((await handlePaymentRequest(request(undefined, headers, url), "initiate", ctx.deps)).status, 403); assert.equal(ctx.calls(), 0);
});
test("payment auth and persistent rate limits fail before gateway work", async () => {
  const ctx = setup(); ctx.deps.customer = async () => null;
  assert.equal((await handlePaymentRequest(request(), "initiate", ctx.deps)).status, 401);
  const limited = setup(); limited.deps.consume = async () => ({ allowed: false, retryAfter: 17 });
  const response = await handlePaymentRequest(request(), "initiate", limited.deps);
  assert.equal(response.status, 429); assert.equal(response.headers.get("retry-after"), "17"); assert.equal(limited.calls(), 0);
});
test("verification limits streamed bodies, rejects JSON lookalikes and client amount overrides", async () => {
  const ctx = setup();
  assert.equal((await handlePaymentRequest(request({ huge: "x".repeat(5000) }), "verify", ctx.deps)).status, 413);
  assert.equal((await handlePaymentRequest(request({}, { "content-type": "application/jsonp" }), "verify", ctx.deps)).status, 415);
  assert.equal((await handlePaymentRequest(request({ orderId: id, amountMinor: 1 }), "initiate", ctx.deps)).status, 400);
  assert.equal((await handlePaymentRequest(request({ orderId: id, userId: id }), "recover", ctx.deps)).status, 400);
  assert.equal(ctx.calls(), 0);
});
test("normal initiation, verification and owned recovery use authenticated identity and no-store", async () => {
  const ctx = setup();
  for (const [action, body] of [["initiate", { orderId: id }], ["recover", { orderId: id }], ["verify", { commerceOrderId: id, gatewayPaymentId: "pay_offline", signature: "a".repeat(64) }]] as const) {
    const response = await handlePaymentRequest(request(body), action, ctx.deps);
    assert.equal(response.status, 200); assert.match(response.headers.get("cache-control")!, /no-store/);
  }
  assert.equal(ctx.calls(), 3);
});
test("auth/throttle/database failures are sanitized and retryable", async () => {
  const ctx = setup(); ctx.deps.consume = async () => { throw new Error("private database credential"); };
  const response = await handlePaymentRequest(request(), "initiate", ctx.deps);
  assert.equal(response.status, 503); assert(!(await response.text()).includes("credential")); assert.equal(ctx.calls(), 0);
});
