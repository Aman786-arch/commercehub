import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ownerTestApproval, approvalOpen, ownerTestQuote, approvedTestOrder, type OwnerTestApproval } from "./owner-test-policy";
import { ownerTestHandler, type OwnerTestActions } from "./owner-test-http";
import { assertVerifiedOwner, OwnerTestError } from "./owner-test-server";
import { controlledTestConfig, controlledTestPurchasing } from "./owner-test-config";
import { createPrismaPaymentStore } from "./prisma-store";
import type { CheckoutVariant } from "../orders/pricing";

const ownerId = randomUUID(), variantId = randomUUID();
const approval = (): OwnerTestApproval => ({ approvalId: randomUUID(), ownerId, variantId, sku: "OFFLINE-SKU", unitPriceMinor: 200, shippingMinor: 0, taxMinor: 0, totalMinor: 200, taxPolicy: "included", shippingPolicy: "owner-collection", expiresAt: new Date(Date.now() + 60 * 60_000).toISOString() });
const variant = (): CheckoutVariant => ({ id: variantId, sku: "OFFLINE-SKU", name: "Default", isActive: true, priceMinor: 200, currency: "INR", inventory: { quantity: 5 }, product: { id: randomUUID(), name: "Offline catalog fixture", slug: "offline-fixture", status: "ACTIVE", images: [] } });
test("controlled approval is explicit, bounded, INR-paise based and rejects preview tax assumptions", () => {
  const a = approval(); assert.deepEqual(ownerTestApproval(JSON.stringify(a)), a); assert(approvalOpen(a));
  for (const patch of [{ totalMinor: 201 }, { unitPriceMinor: 2.5 }, { taxPolicy: "preview" }, { taxMinor: 1 }, { shippingPolicy: "preview" }, { shippingMinor: 20, totalMinor: 220 }, { ownerId: "first-signup" }, { variantId: "any" }, { expiresAt: "invalid" }, { currency: "USD" }]) assert.equal(ownerTestApproval(JSON.stringify({ ...a, ...patch })), null);
  assert(!approvalOpen({ ...a, expiresAt: new Date(Date.now() - 1).toISOString() }));
  assert(!approvalOpen({ ...a, expiresAt: new Date(Date.now() + 25 * 60 * 60_000).toISOString() }));
});
test("one approved SKU produces exact server totals and immutable settlement scope", () => {
  const a = approval(), v = variant(), q = ownerTestQuote(a, ownerId, [v]);
  assert.equal(q.totalMinor, 200); assert.equal(q.currency, "INR"); assert.equal(q.items[0].quantity, 1); assert(approvedTestOrder(a, ownerId, q));
  for (const patch of [{ totalMinor: 201 }, { currency: "USD" }, { shippingMinor: 1 }, { pricingPolicyVersion: "foundation-inr-preview-v2" }, { items: [{ ...q.items[0], quantity: 2 }] }, { items: [{ ...q.items[0], sku: "OTHER" }] }]) assert(!approvedTestOrder(a, ownerId, { ...q, ...patch }));
  assert(!approvedTestOrder(a, randomUUID(), q));
  for (const change of [{ priceMinor: 201 }, { currency: "USD" }, { isActive: false }, { inventory: { quantity: 0 } }, { product: { ...v.product, status: "DRAFT" } }, { product: { ...v.product, slug: "demo-other" } }]) assert.throws(() => ownerTestQuote(a, ownerId, [{ ...v, ...change }]));
});
test("OWNER membership and verified user must be confirmed by server-side database query", async () => {
  for (const eligible of [true, false]) {
    let called = false;
    const tx = { $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => { called = true; const text = sql.join("?"); assert.match(text, /m\.role='OWNER'/); assert.match(text, /emailVerified/); assert(values.includes(ownerId)); return [{ eligible }]; } } as unknown as Parameters<typeof assertVerifiedOwner>[0];
    if (eligible) await assertVerifiedOwner(tx, ownerId); else await assert.rejects(() => assertVerifiedOwner(tx, ownerId), OwnerTestError);
    assert(called);
  }
});
function deps(authorized = true) {
  let actions = 0, throttles = 0;
  const d = { origin: () => "https://production.example", customer: async () => { if (!authorized) throw new OwnerTestError("Verified OWNER access required."); return { id: ownerId, email: "offline@example.test", name: "Offline", emailVerified: true }; }, consume: async () => { throttles++; return { allowed: true }; }, readiness: async () => { actions++; return { publicCheckoutEnabled: false, executionEnabled: false }; }, checkout: async () => { actions++; throw new OwnerTestError("Not approved.", 503); }, create: async () => { actions++; throw new OwnerTestError("Not approved.", 503); }, initiate: async () => { actions++; throw new OwnerTestError("Not approved.", 503); }, verify: async () => { actions++; return "ALREADY_SETTLED"; }, recover: async () => { actions++; return "ALREADY_SETTLED"; } } as unknown as OwnerTestActions;
  return { d, actions: () => actions, throttles: () => throttles };
}
test("ordinary customers are denied on every controlled endpoint before data, throttles, provider or mutations", async () => {
  const s = deps(false);
  for (const action of ["readiness", "checkout", "create", "initiate", "verify", "recover"]) {
    const r = await ownerTestHandler(new Request("https://production.example/api/owner-live-test/" + action, { method: ["readiness", "checkout"].includes(action) ? "GET" : "POST", headers: { Origin: "https://production.example", "Content-Type": "application/json" }, body: ["readiness", "checkout"].includes(action) ? undefined : "{}" }), action, s.d);
    assert.equal(r.status, 403); assert.match(r.headers.get("cache-control")!, /no-store/);
  }
  assert.equal(s.actions(), 0); assert.equal(s.throttles(), 0);
});
test("controlled HTTP rejects cross-origin requests and client amount overrides", async () => {
  const s = deps();
  assert.equal((await ownerTestHandler(new Request("https://production.example/api/owner-live-test/readiness", { headers: { Origin: "https://evil.example" } }), "readiness", s.d)).status, 403);
  const r = await ownerTestHandler(new Request("https://production.example/api/owner-live-test/initiate", { method: "POST", headers: { Origin: "https://production.example", "Content-Type": "application/json" }, body: JSON.stringify({ orderId: randomUUID(), amountMinor: 1 }) }), "initiate", s.d);
  assert.equal(r.status, 400); assert.equal(s.actions(), 0);
  assert.equal((await ownerTestHandler(new Request("https://production.example/api/owner-live-test/readiness"), "readiness", s.d)).status, 200);
});
test("no approval, public flags or Test credentials can accidentally open controlled purchasing", () => {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production", BETTER_AUTH_URL: "https://commercehub-aman.vercel.app", COMMERCEHUB_CHECKOUT_MODE: "razorpay-live-staged-v1", COMMERCEHUB_PAYMENTS_ENABLED: "false", NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "false", COMMERCEHUB_CATALOG_APPROVAL: "inr-portfolio-v1", DATABASE_URL: "postgresql://commercehub_app_runtime:synthetic-private@ep-offline-production.c-3.ap-southeast-1.aws.neon.tech/commercehub_production?sslmode=verify-full", COMMERCEHUB_PRODUCTION_DATABASE_HOST: "ep-offline-production.c-3.ap-southeast-1.aws.neon.tech", RAZORPAY_KEY_ID: "rzp_live_OFFLINE", RAZORPAY_KEY_SECRET: "synthetic-private-".repeat(3), RAZORPAY_WEBHOOK_SECRET: "synthetic-webhook-".repeat(3), COMMERCEHUB_OWNER_LIVE_TEST_APPROVAL: JSON.stringify(approval()) };
  assert(controlledTestConfig(env)); assert.equal(controlledTestPurchasing(env), null);
  assert(controlledTestPurchasing({ ...env, COMMERCEHUB_OWNER_LIVE_TEST_ENABLED: "true" }));
  for (const patch of [{ COMMERCEHUB_PAYMENTS_ENABLED: "true" }, { NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "true" }, { RAZORPAY_KEY_ID: "rzp_test_OFFLINE" }, { COMMERCEHUB_OWNER_LIVE_TEST_APPROVAL: undefined }, { COMMERCEHUB_CHECKOUT_MODE: "razorpay-live-v1" }]) assert.equal(controlledTestConfig({ ...env, ...patch }), null);
  const expired = { ...env, COMMERCEHUB_OWNER_LIVE_TEST_APPROVAL: JSON.stringify({ ...approval(), expiresAt: new Date(Date.now() - 1000).toISOString() }), COMMERCEHUB_OWNER_LIVE_TEST_ENABLED: "true" };
  assert(controlledTestConfig(expired)); assert.equal(controlledTestPurchasing(expired), null); // Recovery/webhooks retain the immutable scope.
});
test("payment reservation reauthorizes inside its locked transaction before creating an attempt", async () => {
  let writes = 0, reads = 0;
  const tx = { $queryRaw: async () => [{ id: randomUUID() }], order: { findFirst: async () => { reads++; return null; } }, paymentAttempt: { create: async () => { writes++; return null; } } };
  const database = { $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(tx) } as unknown as ReturnType<Parameters<typeof createPrismaPaymentStore>[0]>;
  const store = createPrismaPaymentStore(() => database, async () => { throw new OwnerTestError("OWNER revoked."); });
  await assert.rejects(() => store.reserve(ownerId, randomUUID()), /OWNER revoked/);
  assert.equal(writes, 0); assert.equal(reads, 0);
});
