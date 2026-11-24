
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import {
  processPaymentWebhook,
  type WebhookDependencies,
} from "./webhook";
import { settleWithExpiryRecovery } from "./settlement-recovery";

const secret = "OFFLINE_WEBHOOK_TEST_SECRET";

function signed(body: Buffer) {
  return createHmac("sha256", secret)
    .update(body)
    .digest("hex");
}

function event(type = "payment.captured") {
  return Buffer.from(
    JSON.stringify({
      event: type,
      payload: {
        payment: {
          entity: {
            id: "pay_test456",
            order_id: "order_test123",
          },
        },
      },
    })
  );
}

function setup() {
  let settled = 0;
  let fetched = 0;

  const deps: WebhookDependencies = {
    webhookSecret: secret,

    loadOrder: async () => ({
      commerceOrderId:
        "11111111-1111-4111-8111-111111111111",
      gatewayOrderId: "order_test123",
      amountMinor: 4999,
      currency: "INR",
    }),

    fetchPayment: async () => {
      fetched++;
      return {
        id: "pay_test456",
        order_id: "order_test123",
        amount: 4999,
        currency: "INR",
        status: "captured",
        captured: true,
      };
    },

    settle: async () => {
      settled++;
      return settled === 1
        ? "PAID"
        : "ALREADY_SETTLED";
    },
  };

  return {
    deps,
    settled: () => settled,
    fetched: () => fetched,
  };
}

test("valid captured webhook reaches settlement", async () => {
  const ctx = setup();
  const body = event();

  assert.equal(
    await processPaymentWebhook(
      body,
      signed(body),
      ctx.deps
    ),
    "PAID"
  );

  assert.equal(ctx.settled(), 1);
});

test("invalid signature blocks payment processing", async () => {
  const ctx = setup();

  await assert.rejects(
    processPaymentWebhook(
      event(),
      "invalid",
      ctx.deps
    ),
    /Invalid webhook signature/
  );

  assert.equal(ctx.fetched(), 0);
  assert.equal(ctx.settled(), 0);
});

test("non-captured event is ignored", async () => {
  const ctx = setup();
  const body = event("payment.authorized");

  assert.equal(
    await processPaymentWebhook(
      body,
      signed(body),
      ctx.deps
    ),
    "IGNORED"
  );

  assert.equal(ctx.settled(), 0);
});

test("uncaptured payment never settles", async () => {
  const ctx = setup();

  ctx.deps.fetchPayment = async () => ({
    id: "pay_test456",
    order_id: "order_test123",
    amount: 4999,
    currency: "INR",
    status: "authorized",
    captured: false,
  });

  const body = event();

  await assert.rejects(
    processPaymentWebhook(
      body,
      signed(body),
      ctx.deps
    ),
    /Payment requires investigation/
  );

  assert.equal(ctx.settled(), 0);
});

test("incorrect INR amount never settles", async () => {
  const ctx = setup();

  ctx.deps.fetchPayment = async () => ({
    id: "pay_test456",
    order_id: "order_test123",
    amount: 5000,
    currency: "INR",
    status: "captured",
    captured: true,
  });

  const body = event();

  await assert.rejects(
    processPaymentWebhook(
      body,
      signed(body),
      ctx.deps
    ),
    /Payment requires investigation/
  );

  assert.equal(ctx.settled(), 0);
});

test("duplicate webhook is safe when settlement is idempotent", async () => {
  const ctx = setup();
  const body = event();

  const first = await processPaymentWebhook(
    body,
    signed(body),
    ctx.deps
  );

  const second = await processPaymentWebhook(
    body,
    signed(body),
    ctx.deps
  );

  assert.equal(first, "PAID");
  assert.equal(second, "ALREADY_SETTLED");
  assert.equal(ctx.settled(), 2);
});

test("unknown captured payment is not acknowledged", async () => {
  const ctx = setup();
  ctx.deps.loadOrder = async () => null;

  const body = event();

  await assert.rejects(
    processPaymentWebhook(
      body,
      signed(body),
      ctx.deps
    ),
    /Payment requires investigation/
  );

  assert.equal(ctx.settled(), 0);
});

test("webhook retry preserves captured evidence across a temporary DB outage and duplicate delivery", async () => {
  const ctx = setup(); const body = event();
  let durable = false, paid = false, unavailable = true, decrements = 0;
  ctx.deps.settle = capture => settleWithExpiryRecovery(capture, {
    persist: async () => { durable = true; },
    settle: async () => {
      if (unavailable) throw Object.assign(new Error("offline database"), { code: "P1001" });
      if (paid) return "ALREADY_SETTLED";
      paid = true; decrements++; return "PAID";
    },
    reconcile: async () => "RECONCILIATION_REQUIRED",
  });
  await assert.rejects(() => processPaymentWebhook(body, signed(body), ctx.deps));
  assert.equal(durable, true); assert.equal(decrements, 0);
  unavailable = false;
  const results = await Promise.all(Array.from({ length: 4 }, () => processPaymentWebhook(body, signed(body), ctx.deps)));
  assert.equal(results.filter(r => r === "PAID").length, 1);
  assert.equal(results.filter(r => r === "ALREADY_SETTLED").length, 3);
  assert.equal(decrements, 1);
});
test("an unmapped signed notification cannot perform a provider lookup before stored-order scope is established", async () => {
  const ctx = setup(); const body = event(); let lookups = 0;
  ctx.deps.loadOrder = async () => null;
  ctx.deps.fetchPayment = async () => { lookups++; throw Error("UNEXPECTED_PROVIDER_READ"); };
  await assert.rejects(() => processPaymentWebhook(body, signed(body), ctx.deps), /Payment requires investigation/);
  assert.equal(lookups, 0); assert.equal(ctx.settled(), 0);
});
