
import assert from "node:assert/strict";
import { test } from "node:test";

import { settleWithExpiryRecovery } from "./settlement-recovery";
import type { VerifiedCapture } from "./prisma-settlement";

const capture: VerifiedCapture = {
  commerceOrderId: "11111111-1111-4111-8111-111111111111",
  gatewayOrderId: "order_test123",
  gatewayPaymentId: "pay_test456",
  amountMinor: 4999,
  currency: "INR",
};

test("successful settlement skips recovery", async () => {
  let recoveryCalls = 0;

  const result = await settleWithExpiryRecovery(capture, {
    settle: async () => "PAID",
    reconcile: async () => {
      recoveryCalls++;
      return "RECONCILIATION_REQUIRED";
    },
  });

  assert.equal(result, "PAID");
  assert.equal(recoveryCalls, 0);
});

test("expired payment triggers reconciliation", async () => {
  let recoveryCalls = 0;

  const result = await settleWithExpiryRecovery(capture, {
    settle: async () => {
      throw new Error("Expired order cannot accept payment");
    },
    reconcile: async (received) => {
      recoveryCalls++;
      assert.deepEqual(received, capture);
      return "RECONCILIATION_REQUIRED";
    },
  });

  assert.equal(result, "RECONCILIATION_REQUIRED");
  assert.equal(recoveryCalls, 1);
});

test("unexpected database errors are not hidden", async () => {
  let recoveryCalls = 0;

  await assert.rejects(
    settleWithExpiryRecovery(capture, {
      settle: async () => {
        throw new Error("DATABASE_UNAVAILABLE");
      },
      reconcile: async () => {
        recoveryCalls++;
        return "RECONCILIATION_REQUIRED";
      },
    }),
    /DATABASE_UNAVAILABLE/
  );

  assert.equal(recoveryCalls, 0);
});

test("verified evidence commits before settlement; temporary failure retries safely", async () => {
  const calls: string[] = [];
  let attempts = 0;
  assert.equal(await settleWithExpiryRecovery(capture, {
    persist: async value => { assert.deepEqual(value, capture); calls.push("persist"); },
    settle: async () => { calls.push("settle"); if (++attempts === 1) throw Object.assign(new Error("offline"), { code: "P2034" }); return "PAID"; },
    reconcile: async () => { throw new Error("must not reconcile transient failure"); },
  }), "PAID");
  assert.deepEqual(calls, ["persist", "settle", "settle"]);
});
test("failed durable persistence prevents settlement and acknowledgement", async () => {
  let writes = 0, calls = 0;
  await assert.rejects(() => settleWithExpiryRecovery(capture, {
    persist: async () => { writes++; throw Object.assign(new Error("offline"), { code: "P1001" }); },
    settle: async () => { calls++; return "PAID"; }, reconcile: async () => "RECONCILIATION_REQUIRED",
  }));
  assert.equal(writes, 2); assert.equal(calls, 0);
});
test("ambiguous P2028 propagates; durable evidence remains available for a later replay", async () => {
  let durable = false, settled = 0;
  await assert.rejects(() => settleWithExpiryRecovery(capture, {
    persist: async () => { durable = true; },
    settle: async () => { settled++; throw Object.assign(new Error("private"), { code: "P2028" }); },
    reconcile: async () => { throw new Error("must not relabel ambiguous failure"); },
  }));
  assert.equal(durable, true); assert.equal(settled, 1);
});
