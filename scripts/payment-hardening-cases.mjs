import "server-only";
import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { installTestNetworkGuard } from "./checkout-test-runtime.mjs";

// No sockets are allowed; all provider responses and transaction delegates below
// are synthetic. Existing real-PostgreSQL acceptance remains separate.
installTestNetworkGuard("offline.invalid");
const id = "11111111-1111-4111-8111-111111111111";
const capture = { commerceOrderId: id, gatewayOrderId: "order_test", gatewayPaymentId: "pay_test", amountMinor: 200, currency: "INR" };
let state, failUpdates = 0;
function reset() {
  state = { order: { id, userId: id, snapshotSealed: true, totalMinor: 200, currency: "INR", status: "PENDING_PAYMENT", version: 0, paymentReference: null, items: [{ variantId: id, quantity: 2 }] },
    attempt: { id, orderId: id, gatewayOrderId: "order_test", gatewayPaymentId: null, amountMinor: 200, currency: "INR", status: "READY", verifiedAt: null }, quantity: 10 };
  failUpdates = 0;
}
let tail = Promise.resolve();
const client = {
  $queryRaw: async () => [{ count: 1, retryAfter: 60 }],
  order: { findFirst: async ({ where }) => where.userId !== state.order.userId ? null : { ...state.order, paymentAttempts: [state.attempt] } },
  paymentAttempt: {
    findUnique: async () => ({ ...state.attempt, order: state.order }),
    findUniqueOrThrow: async () => state.attempt,
  },
  $transaction(work) {
    const run = tail.then(async () => {
      const draft = structuredClone(state);
      const tx = {
        async $queryRaw(strings) {
          const sql = strings.join("?");
          if (sql.includes("AS expired")) return [{ expired: false }];
          if (sql.includes('FROM "Inventory"')) return [{ quantity: draft.quantity }];
          return [{ id }];
        },
        order: {
          findUnique: async () => draft.order,
          findUniqueOrThrow: async () => draft.order,
          update: async ({ data }) => {
            if (failUpdates > 0) { failUpdates--; throw Object.assign(new Error("offline failure"), { code: "P1001" }); }
            Object.assign(draft.order, data, { version: draft.order.version + 1 }); return draft.order;
          },
        },
        paymentAttempt: { findUnique: async () => draft.attempt, update: async ({ data }) => { Object.assign(draft.attempt, data); return draft.attempt; } },
        inventory: { updateMany: async ({ data }) => { draft.quantity -= data.quantity.decrement; return { count: 1 }; } },
      };
      const result = await work(tx); state = draft; return result;
    });
    tail = run.catch(() => {}); return run;
  },
};
globalThis.commerceHubPrisma = client;
const moduleValue = value => value.default ?? value;
const { recordCaptureEvidence, recordVerifiedCapture, recordCaptureForReconciliation } = moduleValue(await import("../src/lib/payments/prisma-settlement.ts"));
const { settleWithExpiryRecovery } = moduleValue(await import("../src/lib/payments/settlement-recovery.ts"));
const gateway = moduleValue(await import("../src/lib/payments/razorpay.ts"));

test("public production blocks payment routes and all gateway calls even with flags and credentials set", async () => {
  const saved = { ...process.env };
  const fetch = globalThis.fetch;
  let calls = 0;
  try {
    process.env.NODE_ENV = "production";
    process.env.VERCEL = "1";
    process.env.COMMERCEHUB_PAYMENTS_ENABLED = "true";
    process.env.RAZORPAY_KEY_ID = "rzp_test_synthetic";
    process.env.RAZORPAY_KEY_SECRET = "synthetic";
    globalThis.fetch = async () => { calls++; throw Error("NETWORK_FORBIDDEN"); };
    const { paymentsEnabled } = moduleValue(await import("../src/lib/payments/feature.ts"));
    assert.equal(paymentsEnabled(), false);
    await assert.rejects(gateway.createRazorpayOrder(200, "INR", id), /disabled/);
    await assert.rejects(gateway.fetchRazorpayPayment("pay_synthetic"), /disabled/);
    await assert.rejects(gateway.findRazorpayOrder(id), /disabled/);
    await assert.rejects(gateway.fetchRazorpayOrderPayments("order_synthetic"), /disabled/);
    for (const action of ["initiate", "verify", "recover", "webhook"]) {
      const { POST } = moduleValue(await import(`../src/app/api/payments/${action}/route.ts`));
      const response = await POST(new Request(`https://portfolio.example/api/payments/${action}`, { method: "POST", body: "{}" }));
      assert.equal(response.status, 503);
    }
    assert.equal(calls, 0);
    process.env.VERCEL_ENV = "production";
    process.env.COMMERCEHUB_PAYMENTS_ENABLED = "false";
    process.env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED = "false";
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    process.env.COMMERCEHUB_CATALOG_APPROVAL = "inr-portfolio-v1";
    process.env.COMMERCEHUB_PRODUCTION_DATABASE_HOST = "ep-production-offline.c-3.ap-southeast-1.aws.neon.tech";
    process.env.DATABASE_URL = `postgresql://commercehub_app_runtime:synthetic@${process.env.COMMERCEHUB_PRODUCTION_DATABASE_HOST}/commercehub_production?sslmode=verify-full`;
    const { getPrisma } = moduleValue(await import("../src/lib/prisma.ts"));
    assert.throws(() => getPrisma(), /Production Prisma injection forbidden/);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    globalThis.fetch = fetch;
  }
});

test("actual capture journal export is idempotent and never regresses captured evidence", async () => {
  reset(); await recordCaptureEvidence(capture);
  assert.equal(state.attempt.status, "VERIFICATION_PENDING"); assert.equal(state.attempt.gatewayPaymentId, "pay_test"); assert(state.attempt.verifiedAt);
  assert.equal(state.quantity, 10);
  state.attempt.status = "CAPTURED";
  const before = structuredClone(state); await recordCaptureEvidence(capture); assert.deepEqual(state, before);
  await assert.rejects(() => recordCaptureEvidence({ ...capture, gatewayPaymentId: "pay_forged" }), /PAYMENT_ID_CONFLICT/);
  await assert.rejects(() => recordCaptureEvidence({ ...capture, currency: "USD" }), /PAYMENT_EVIDENCE_MISMATCH/);
  await assert.rejects(() => recordCaptureForReconciliation({ ...capture, currency: "USD" }), /PAYMENT_EVIDENCE_MISMATCH/);
});
test("actual settlement exports retain journal on rollback and recover once on replay", async () => {
  reset(); failUpdates = 2;
  const deps = { persist: recordCaptureEvidence, settle: recordVerifiedCapture, reconcile: recordCaptureForReconciliation };
  await assert.rejects(() => settleWithExpiryRecovery(capture, deps));
  assert.equal(state.quantity, 10); assert.equal(state.order.status, "PENDING_PAYMENT");
  assert.equal(state.attempt.status, "VERIFICATION_PENDING"); assert.equal(state.attempt.gatewayPaymentId, "pay_test");
  const results = await Promise.all(Array.from({ length: 4 }, () => settleWithExpiryRecovery(capture, deps)));
  assert.equal(results.filter(r => r === "PAID").length, 1);
  assert.equal(results.filter(r => r === "ALREADY_SETTLED").length, 3);
  assert.equal(state.quantity, 8); assert.equal(state.order.version, 1); assert.equal(state.attempt.status, "CAPTURED");
});
test("actual settlement reconciles stock failure while preserving captured identity", async () => {
  reset(); state.quantity = 1;
  assert.equal(await settleWithExpiryRecovery(capture, { persist: recordCaptureEvidence, settle: recordVerifiedCapture, reconcile: recordCaptureForReconciliation }), "RECONCILIATION_REQUIRED");
  assert.equal(state.quantity, 1); assert.equal(state.order.status, "PENDING_PAYMENT"); assert.equal(state.attempt.gatewayPaymentId, "pay_test");
});
test("adapter rejects live keys and invalid amounts before fetch", async () => {
  let fetched = 0; globalThis.fetch = async () => { fetched++; throw new Error("not allowed"); };
  process.env.RAZORPAY_KEY_ID = "rzp_live_SYNTHETIC"; process.env.RAZORPAY_KEY_SECRET = "OFFLINE_SYNTHETIC_SECRET";
  await assert.rejects(() => gateway.createRazorpayOrder(100, "INR", id));
  process.env.RAZORPAY_KEY_ID = "rzp_test_OFFLINE";
  await assert.rejects(() => gateway.createRazorpayOrder(100, "USD", id));
  await assert.rejects(() => gateway.fetchRazorpayPayment("pay_/../../"));
  assert.equal(fetched, 0);
});
test("receipt recovery is bounded, exact and cannot select an ambiguous gateway order", async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_OFFLINE"; process.env.RAZORPAY_KEY_SECRET = "OFFLINE_SYNTHETIC_SECRET";
  const order = { id: "order_test", receipt: id, amount: 200, currency: "INR", status: "created" };
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, "GET"); assert.equal(options.redirect, "error");
    assert.equal(String(url), `https://api.razorpay.com/v1/orders?receipt=${id}&count=2`);
    return Response.json({ items: [order] });
  };
  assert.equal((await gateway.findRazorpayOrder(id)).id, "order_test");
  globalThis.fetch = async () => Response.json({ items: [order, order] });
  await assert.rejects(() => gateway.findRazorpayOrder(id));
  globalThis.fetch = async () => Response.json({ items: [{ ...order, receipt: "wrong" }] });
  await assert.rejects(() => gateway.findRazorpayOrder(id));
  globalThis.fetch = async () => new Response("x".repeat(65537));
  await assert.rejects(() => gateway.findRazorpayOrder(id));
});

test("actual owned-recovery export denies another customer before any provider request", async () => {
  reset(); let fetches = 0;
  globalThis.fetch = async () => { fetches++; throw new Error("must not fetch"); };
  const { recoverOwnedPayment } = moduleValue(await import("../src/lib/payments/checkout-dependencies.ts"));
  await assert.rejects(() => recoverOwnedPayment("22222222-2222-4222-8222-222222222222", id), /PAYMENT_NOT_FOUND/);
  assert.equal(fetches, 0);
});
test("actual recovery re-fetches journaled capture and reconciles a cancelled order", async () => {
  reset(); state.order.status = "CANCELLED";
  await recordCaptureEvidence(capture);
  globalThis.fetch = async () => Response.json({ id: "pay_test", order_id: "order_test", amount: 200, currency: "INR", status: "captured", captured: true });
  const { recoverOwnedPayment } = moduleValue(await import("../src/lib/payments/checkout-dependencies.ts"));
  assert.equal(await recoverOwnedPayment(id, id), "RECONCILIATION_REQUIRED");
  assert.equal(state.quantity, 10); assert.equal(state.order.status, "CANCELLED");
});
test("actual webhook route rejects forged bytes and retries a signed capture after DB rollback", async () => {
  reset();
  process.env.COMMERCEHUB_PAYMENTS_ENABLED = "true"; // synthetic child only; restored below
  process.env.BETTER_AUTH_SECRET = "OFFLINE_ONLY_AUTH_SECRET_WITH_MORE_THAN_32_CHARACTERS";
  process.env.BETTER_AUTH_URL = "https://shop.example";
  process.env.RAZORPAY_KEY_ID = "rzp_test_OFFLINE";
  process.env.RAZORPAY_WEBHOOK_SECRET = "OFFLINE_WEBHOOK_SECRET";
  let fetches = 0;
  globalThis.fetch = async () => { fetches++; return Response.json({ id: "pay_test", order_id: "order_test", amount: 200, currency: "INR", status: "captured", captured: true }); };
  const { POST } = moduleValue(await import("../src/app/api/payments/webhook/route.ts"));
  const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_test", order_id: "order_test" } } } });
  const signature = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET).update(body).digest("hex");
  const request = value => new Request("https://shop.example/api/payments/webhook", { method: "POST", headers: { "x-razorpay-signature": value, "content-type": "application/json" }, body });
  try {
    assert.equal((await POST(request("a".repeat(64)))).status, 401); assert.equal(fetches, 0);
    failUpdates = 2;
    assert.equal((await POST(request(signature))).status, 503);
    assert.equal(state.quantity, 10); assert.equal(state.attempt.status, "VERIFICATION_PENDING");
    assert.equal((await POST(request(signature))).status, 200);
    assert.equal((await POST(request(signature))).status, 200);
    assert.equal(state.quantity, 8); assert.equal(state.order.version, 1);
  } finally { process.env.COMMERCEHUB_PAYMENTS_ENABLED = "false"; }
});

test("historical USD capture evidence, settlement and recovery preserve the original currency and amount", async () => {
  reset(); state.order.currency = "USD"; state.attempt.currency = "USD";
  const legacy = { ...capture, currency: "USD" };
  const originalAmount = state.order.totalMinor;
  await recordCaptureEvidence(legacy);
  const deps = { persist: recordCaptureEvidence, settle: recordVerifiedCapture, reconcile: recordCaptureForReconciliation };
  assert.equal(await settleWithExpiryRecovery(legacy, deps), "PAID");
  assert.equal(await settleWithExpiryRecovery(legacy, deps), "ALREADY_SETTLED");
  assert.equal(state.order.currency, "USD"); assert.equal(state.attempt.currency, "USD");
  assert.equal(state.order.totalMinor, originalAmount); assert.equal(state.quantity, 8);
  await assert.rejects(() => recordCaptureEvidence(capture), /PAYMENT_EVIDENCE_MISMATCH/);
  globalThis.fetch = async () => Response.json({ id: "pay_test", order_id: "order_test", amount: originalAmount, currency: "USD", status: "captured", captured: true });
  const { recoverOwnedPayment } = moduleValue(await import("../src/lib/payments/checkout-dependencies.ts"));
  assert.equal(await recoverOwnedPayment(id, id), "ALREADY_SETTLED");
});

test("new gateway orders transmit exact integer paise and INR and reject legacy USD before fetch", async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_OFFLINE"; process.env.RAZORPAY_KEY_SECRET = "OFFLINE_SYNTHETIC_SECRET";
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls++; assert.equal(options.method, "POST");
    assert.deepEqual(JSON.parse(options.body), { amount: 129901, currency: "INR", receipt: id });
    return Response.json({ id: "order_paise", amount: 129901, currency: "INR", status: "created" });
  };
  assert.equal((await gateway.createRazorpayOrder(129901, "INR", id)).amount, 129901);
  await assert.rejects(() => gateway.createRazorpayOrder(129901, "USD", id));
  await assert.rejects(() => gateway.createRazorpayOrder(99, "INR", id));
  assert.equal(calls, 1);
});
