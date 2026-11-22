
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import {
  verifyAndSettleCheckout,
  type VerificationDependencies,
} from "./checkout-verification";

const secret = "OFFLINE_TEST_SECRET";
const orderId = "order_test123";
const paymentId = "pay_test456";

function signature() {
  return createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

function setup() {
  let settlementCalls = 0;
  let fetchCalls = 0;

  const deps: VerificationDependencies = {
    keySecret: secret,

    loadPayment: async () => ({
      commerceOrderId: "commerce-order-123",
      gatewayOrderId: orderId,
      amountMinor: 4999,
      currency: "INR",
    }),

    fetchPayment: async () => {
      fetchCalls++;

      return {
        id: paymentId,
        order_id: orderId,
        amount: 4999,
        currency: "INR",
        status: "captured",
        captured: true,
      };
    },

    settle: async () => {
      settlementCalls++;
      return "PAID";
    },
  };

  const input = {
    userId: "user-123",
    commerceOrderId: "commerce-order-123",
    gatewayPaymentId: paymentId,
    signature: signature(),
  };

  return {
    deps,
    input,
    getSettlementCalls: () => settlementCalls,
    getFetchCalls: () => fetchCalls,
  };
}

test("valid captured payment reaches settlement", async () => {
  const ctx = setup();

  assert.equal(
    await verifyAndSettleCheckout(ctx.input, ctx.deps),
    "PAID"
  );

  assert.equal(ctx.getSettlementCalls(), 1);
  assert.equal(ctx.getFetchCalls(), 1);
});

test("invalid signature blocks gateway fetch and settlement", async () => {
  const ctx = setup();

  await assert.rejects(
    verifyAndSettleCheckout(
      { ...ctx.input, signature: "fake" },
      ctx.deps
    ),
    /INVALID_PAYMENT_SIGNATURE/
  );

  assert.equal(ctx.getFetchCalls(), 0);
  assert.equal(ctx.getSettlementCalls(), 0);
});

test("missing authorized payment blocks settlement", async () => {
  const ctx = setup();
  ctx.deps.loadPayment = async () => null;

  await assert.rejects(
    verifyAndSettleCheckout(ctx.input, ctx.deps),
    /PAYMENT_NOT_FOUND/
  );

  assert.equal(ctx.getFetchCalls(), 0);
  assert.equal(ctx.getSettlementCalls(), 0);
});

test("uncaptured payment cannot settle", async () => {
  const ctx = setup();

  ctx.deps.fetchPayment = async () => ({
    id: paymentId,
    order_id: orderId,
    amount: 4999,
    currency: "INR",
    status: "authorized",
    captured: false,
  });

  await assert.rejects(
    verifyAndSettleCheckout(ctx.input, ctx.deps),
    /PAYMENT_NOT_CAPTURED/
  );

  assert.equal(ctx.getSettlementCalls(), 0);
});

test("wrong payment amount cannot settle", async () => {
  const ctx = setup();

  ctx.deps.fetchPayment = async () => ({
    id: paymentId,
    order_id: orderId,
    amount: 5000,
    currency: "INR",
    status: "captured",
    captured: true,
  });

  await assert.rejects(
    verifyAndSettleCheckout(ctx.input, ctx.deps),
    /PAYMENT_AMOUNT_MISMATCH/
  );

  assert.equal(ctx.getSettlementCalls(), 0);
});

test("gateway fetch failure does not settle", async () => {
  const ctx = setup();

  ctx.deps.fetchPayment = async () => {
    throw new Error("GATEWAY_UNAVAILABLE");
  };

  await assert.rejects(
    verifyAndSettleCheckout(ctx.input, ctx.deps),
    /GATEWAY_UNAVAILABLE/
  );

  assert.equal(ctx.getSettlementCalls(), 0);
});
