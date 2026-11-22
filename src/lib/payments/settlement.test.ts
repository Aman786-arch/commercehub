
import assert from "node:assert/strict";
import { test } from "node:test";
import { decideSettlement, type SettlementInput } from "./settlement";

const valid: SettlementInput = {
  paymentVerified: true,
  orderStatus: "PENDING_PAYMENT",
  sameRecordedPayment: false,
  expired: false,
  stockAvailable: true,
};

test("settles verified payment with available stock", () => {
  assert.equal(decideSettlement(valid), "SETTLE");
});

test("rejects unverified payment", () => {
  assert.equal(
    decideSettlement({ ...valid, paymentVerified: false }),
    "REJECT_UNVERIFIED"
  );
});

test("already paid order is idempotent", () => {
  assert.equal(
    decideSettlement({
      ...valid,
      orderStatus: "PAID",
      sameRecordedPayment: true,
    }),
    "ALREADY_SETTLED"
  );
});

test("conflicting payment cannot replace paid evidence", () => {
  assert.equal(
    decideSettlement({
      ...valid,
      orderStatus: "PAID",
      sameRecordedPayment: false,
    }),
    "PAYMENT_CONFLICT"
  );
});

test("cancelled order requires reconciliation", () => {
  assert.equal(
    decideSettlement({ ...valid, orderStatus: "CANCELLED" }),
    "RECONCILIATION_REQUIRED"
  );
});

test("expired order requires reconciliation", () => {
  assert.equal(
    decideSettlement({ ...valid, expired: true }),
    "RECONCILIATION_REQUIRED"
  );
});

test("insufficient inventory requires reconciliation", () => {
  assert.equal(
    decideSettlement({ ...valid, stockAvailable: false }),
    "RECONCILIATION_REQUIRED"
  );
});

test("fulfilled order does not settle again", () => {
  assert.equal(
    decideSettlement({
      ...valid,
      orderStatus: "FULFILLED",
      sameRecordedPayment: true,
    }),
    "ALREADY_SETTLED"
  );
});
