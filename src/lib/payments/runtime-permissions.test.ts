import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { paymentRuntimeColumns, paymentRuntimeReady } from "./runtime-permissions";
import { ownerTestApproval, ownerTestQuote } from "./owner-test-policy";
import { randomUUID } from "node:crypto";

test("payment-attempt UPDATE grants exclude immutable amount, currency, ownership and IDs", () => {
  const update = paymentRuntimeColumns.find(g => g.table === "PaymentAttempt" && g.privilege === "UPDATE")!;
  assert.deepEqual([...update.columns].sort(), ["gatewayOrderId", "gatewayPaymentId", "status", "verifiedAt", "updatedAt"].sort());
  const apply = readFileSync("prisma/production-payments/001_permissions.review.sql", "utf8");
  assert(!/GRANT\s+(?:INSERT|UPDATE)(?:\s*,\s*UPDATE)?\s+ON/i.test(apply));
  assert(!/GRANT[^;]*ON public\."Inventory"/i.test(apply));
  assert(!/WITH GRANT OPTION|GRANT ALL|GRANT DELETE|GRANT TRUNCATE/i.test(apply));
});
test("rollback revokes exactly proposed column grants while preserving pre-existing inventory/admin permissions", () => {
  const apply = readFileSync("prisma/production-payments/001_permissions.review.sql", "utf8");
  const rollback = readFileSync("prisma/production-payments/001_permissions.rollback.review.sql", "utf8");
  const grants = [...apply.matchAll(/GRANT (INSERT|UPDATE) (\([^;]+?\)) ON (public\."\w+") TO commercehub_app_runtime;/g)];
  assert.equal(grants.length, 4);
  for (const [,priv,cols,table] of grants) assert(rollback.includes(`REVOKE ${priv} ${cols} ON ${table} FROM commercehub_app_runtime RESTRICT;`));
  assert(!/REVOKE[^;]*ON public\."Inventory"/i.test(rollback));
  assert.match(rollback, /CONTROLLED_ORDER_EXISTS_RECONCILE_BEFORE_REVOKING/);
  assert.match(apply, /PAYMENT_GRANT_BASELINE_CHANGED/);
});
test("readiness accepts effective column privileges and fails closed on missing privileges", async () => {
  for (const ready of [true, false]) {
    let called = false;
    const db = { $queryRaw: async (query: { sql: string; values: unknown[] }) => {
      called = true; assert.match(query.sql, /has_column_privilege/); assert(!query.sql.includes("has_table_privilege"));
      assert(query.values.includes('public."PaymentAttempt"')); assert(query.values.includes("verifiedAt")); assert(query.values.includes("updatedAt"));
      return [{ ready }];
    } } as unknown as Parameters<typeof paymentRuntimeReady>[0];
    assert.equal(await paymentRuntimeReady(db), ready); assert(called);
  }
});
test("lawfully unregistered tax treatment does not invent a product exemption or add GST", () => {
  const ownerId = randomUUID(), variantId = randomUUID();
  const approval = ownerTestApproval(JSON.stringify({ approvalId: randomUUID(), ownerId, variantId, sku: "OFFLINE", unitPriceMinor: 200, shippingMinor: 0, taxMinor: 0, totalMinor: 200, taxPolicy: "unregistered-no-gst-collected", shippingPolicy: "owner-collection", expiresAt: new Date(Date.now() + 3600000).toISOString() }));
  assert(approval); assert.notEqual(approval.taxPolicy, "merchant-approved-exempt");
  const q = ownerTestQuote(approval, ownerId, [{ id: variantId, sku: "OFFLINE", name: "Offline", isActive: true, priceMinor: 200, currency: "INR", inventory: { quantity: 1 }, product: { id: randomUUID(), name: "Offline", slug: "offline", status: "ACTIVE", images: [] } }]);
  assert.equal(q.totalMinor, 200); assert.equal(q.taxMinor, 0);
  assert.equal(ownerTestApproval(JSON.stringify({ ...approval, taxMinor: 36, totalMinor: 236 })), null);
});
