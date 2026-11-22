
import assert from "node:assert/strict";
import { test } from "node:test";

import { verifyCapturedPayment } from "./verification";

const evidence = {
  gatewayOrderId: "order_test123",
  gatewayPaymentId: "pay_test456",
  amountMinor: 4999,
  currency: "INR",
};

const payment = {
  id: "pay_test456",
  order_id: "order_test123",
  amount: 4999,
  currency: "INR",
  status: "captured",
  captured: true,
};

test("accepts matching captured INR payment", () => {
  assert.deepEqual(
    verifyCapturedPayment(evidence, payment),
    { verified: true, paymentId: "pay_test456" }
  );
});

test("rejects incorrect payment ID", () => {
  assert.equal(
    verifyCapturedPayment(evidence, {
      ...payment,
      id: "pay_wrong",
    }).verified,
    false
  );
});

test("rejects incorrect Razorpay order ID", () => {
  assert.equal(
    verifyCapturedPayment(evidence, {
      ...payment,
      order_id: "order_wrong",
    }).verified,
    false
  );
});

test("rejects mismatched amount", () => {
  assert.equal(
    verifyCapturedPayment(evidence, {
      ...payment,
      amount: 5000,
    }).verified,
    false
  );
});

test("rejects currency substitution", () => {
  assert.equal(
    verifyCapturedPayment(evidence, {
      ...payment,
      currency: "USD",
    }).verified,
    false
  );
});

test("rejects authorized but uncaptured payment", () => {
  assert.equal(
    verifyCapturedPayment(evidence, {
      ...payment,
      status: "authorized",
      captured: false,
    }).verified,
    false
  );
});
