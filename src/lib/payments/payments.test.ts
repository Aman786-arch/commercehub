
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  initiatePayment,
  type PaymentStore,
  type PaymentGateway,
} from "./service";

const userId = "test-user";
const orderId = "test-order";

test("reuses an existing Razorpay order", async () => {
  const store: PaymentStore = {
    reserve: async () => ({
      id: "attempt-1",
      gatewayOrderId: "order_existing",
      amountMinor: 4999,
      currency: "INR",
      status: "READY",
      newlyCreated: false,
    }),
    markReady: async () => {},
  };

  let calls = 0;

  const gateway: PaymentGateway = {
    createOrder: async () => {
      calls++;
      throw Error("Gateway must not be called");
    },
  };

  const result = await initiatePayment(
    store,
    gateway,
    userId,
    orderId
  );

  assert.equal(result.status, "READY");
  assert.equal(calls, 0);
});

test("ambiguous attempt never creates another gateway order", async () => {
  const store: PaymentStore = {
    reserve: async () => ({
      id: "attempt-2",
      gatewayOrderId: null,
      amountMinor: 4999,
      currency: "INR",
      status: "INITIATING",
      newlyCreated: false,
    }),
    markReady: async () => {},
  };

  let calls = 0;

  const gateway: PaymentGateway = {
    createOrder: async () => {
      calls++;
      throw Error("Gateway must not be called");
    },
  };

  const result = await initiatePayment(
    store,
    gateway,
    userId,
    orderId
  );

  assert.equal(result.status, "PENDING_RECONCILIATION");
  assert.equal(calls, 0);
});

test("new reservation creates exactly one Razorpay order", async () => {
  let gatewayCalls = 0;
  let storedOrderId = "";

  const store: PaymentStore = {
    reserve: async () => ({
      id: "attempt-new",
      gatewayOrderId: null,
      amountMinor: 4999,
      currency: "INR",
      status: "INITIATING",
      newlyCreated: true,
    }),
    markReady: async (_attemptId, gatewayOrderId) => {
      storedOrderId = gatewayOrderId;
    },
  };

  const gateway: PaymentGateway = {
    createOrder: async (amount, currency, receipt) => {
      gatewayCalls++;

      assert.equal(amount, 4999);
      assert.equal(currency, "INR");
      assert.equal(receipt, "attempt-new");

      return {
        id: "order_test123",
        amount: 4999,
        currency: "INR",
        status: "created",
      };
    },
  };

  const result = await initiatePayment(
    store,
    gateway,
    userId,
    orderId
  );

  assert.equal(result.status, "READY");
  assert.equal(gatewayCalls, 1);
  assert.equal(storedOrderId, "order_test123");
});

test("concurrent initiation creates one gateway order and keeps ambiguous siblings pending", async () => {
  let reserved = false, created = 0;
  const store: PaymentStore = {
    reserve: async () => { const newlyCreated = !reserved; reserved = true; return { id: "attempt", gatewayOrderId: null, amountMinor: 4999, currency: "INR", status: "INITIATING", newlyCreated }; },
    markReady: async () => {},
  };
  const results = await Promise.all(Array.from({ length: 8 }, () => initiatePayment(store, { createOrder: async () => {
    created++; return { id: "order_one", amount: 4999, currency: "INR", status: "created" };
  } }, userId, orderId)));
  assert.equal(created, 1); assert.equal(results.filter(r => r.status === "READY").length, 1);
});
test("lost create response recovers by receipt without a second POST", async () => {
  let reserved = false, creates = 0, reads = 0, mapping = "";
  const store: PaymentStore = {
    reserve: async () => { const newlyCreated = !reserved; reserved = true; return { id: "attempt", gatewayOrderId: null, amountMinor: 4999, currency: "INR", status: "INITIATING", newlyCreated }; },
    markReady: async (_id, value) => { mapping = value; },
  };
  const gateway: PaymentGateway = {
    createOrder: async () => { creates++; throw new Error("lost response"); },
    findOrder: async receipt => { reads++; assert.equal(receipt, "attempt"); return { id: "order_recovered", amount: 4999, currency: "INR", status: "created" }; },
  };
  assert.equal((await initiatePayment(store, gateway, userId, orderId)).status, "PENDING_RECONCILIATION");
  assert.equal((await initiatePayment(store, gateway, userId, orderId)).status, "READY");
  assert.equal(creates, 1); assert.equal(reads, 1); assert.equal(mapping, "order_recovered");
});
test("absent receipt lookup never authorizes a second create; expired or foreign order never calls gateway", async () => {
  let creates = 0;
  const gateway: PaymentGateway = { createOrder: async () => { creates++; throw new Error("unexpected"); }, findOrder: async () => null };
  const store: PaymentStore = { reserve: async () => ({ id: "attempt", gatewayOrderId: null, amountMinor: 4999, currency: "INR", status: "INITIATING", newlyCreated: false }), markReady: async () => {} };
  assert.equal((await initiatePayment(store, gateway, userId, orderId)).status, "PENDING_RECONCILIATION");
  store.reserve = async () => { throw new Error("PAYMENT_ORDER_UNAVAILABLE"); };
  await assert.rejects(() => initiatePayment(store, gateway, userId, orderId), /PAYMENT_ORDER_UNAVAILABLE/);
  assert.equal(creates, 0);
});

test("receipt recovery of an already paid gateway order persists a nonpayable mapping", async () => {
  let status = "INITIATING";
  const store: PaymentStore = {
    reserve: async () => ({ id: "attempt", gatewayOrderId: status === "INITIATING" ? null : "order_paid", amountMinor: 4999, currency: "INR", status: status as "INITIATING" | "VERIFICATION_PENDING", newlyCreated: false }),
    markReady: async (_id, _gatewayId, next) => { status = next!; },
  };
  const gateway: PaymentGateway = {
    createOrder: async () => { throw new Error("must not create"); },
    findOrder: async () => ({ id: "order_paid", amount: 4999, currency: "INR", status: "paid" }),
  };
  assert.equal((await initiatePayment(store, gateway, userId, orderId)).status, "PENDING_RECONCILIATION");
  assert.equal(status, "VERIFICATION_PENDING");
  assert.equal((await initiatePayment(store, gateway, userId, orderId)).status, "PENDING_RECONCILIATION");
});

test("legacy USD reservations cannot initiate any new gateway payment", async () => {
  let creates = 0;
  const store: PaymentStore = {
    reserve: async () => ({ id: "legacy", gatewayOrderId: "order_old", amountMinor: 4999, currency: "USD", status: "READY", newlyCreated: false }),
    markReady: async () => { throw new Error("must not write"); },
  };
  await assert.rejects(() => initiatePayment(store, { createOrder: async () => { creates++; throw new Error("must not fetch"); } }, userId, orderId), /PAYMENT_SNAPSHOT_MISMATCH/);
  assert.equal(creates, 0);
});
