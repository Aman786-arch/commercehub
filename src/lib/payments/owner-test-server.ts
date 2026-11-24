import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "../prisma";
import { currentCustomer } from "../auth/session";
import { createPrismaOrderStore } from "../orders/prisma-store";
import { createPendingOrder } from "../orders/service";
import type { OrderStore } from "../orders/service";
import type { CheckoutInput } from "@/types/order";
import { createPrismaPaymentStore } from "./prisma-store";
import { initiatePayment } from "./service";
import { createRazorpayOrder, findRazorpayOrder, fetchRazorpayPayment, fetchRazorpayOrderPayments } from "./razorpay";
import { controlledTestConfig, controlledTestPurchasing } from "./owner-test-config";
import { approvedTestOrder, ownerTestQuote, type OwnerTestApproval } from "./owner-test-policy";
import { verifyAndSettleCheckout, type CheckoutPaymentInput } from "./checkout-verification";
import { verifyCapturedPayment } from "./verification";
import { recordCaptureEvidence, recordVerifiedCapture, recordCaptureForReconciliation, type VerifiedCapture } from "./prisma-settlement";
import { settleWithExpiryRecovery } from "./settlement-recovery";
import { getPublicCatalog } from "../server/catalog";

export class OwnerTestError extends Error { constructor(message: string, readonly status = 403) { super(message); } }
export async function assertVerifiedOwner(tx: Pick<Prisma.TransactionClient, "$queryRaw">, userId: string) {
  const [row] = await tx.$queryRaw<{ eligible: boolean }[]>`SELECT EXISTS(SELECT 1 FROM public."AdminMembership" m JOIN public."User" u ON u.id=m."userId" WHERE m."userId"=${userId}::uuid AND m.role='OWNER' AND u."emailVerified"=true) AS eligible`;
  if (row?.eligible !== true) throw new OwnerTestError("Verified OWNER access required.");
}
export async function ownerTestCustomer(headers: Headers) {
  const user = await currentCustomer(headers);
  if (!user) throw new OwnerTestError("Sign in required.", 401);
  if (!user.emailVerified) throw new OwnerTestError("Verified OWNER access required.");
  await getPrisma().$transaction(async tx => { await tx.$executeRaw`SET TRANSACTION READ ONLY`; await assertVerifiedOwner(tx, user.id); });
  return user;
}
function configuration(userId?: string, purchasing = false) {
  const c = purchasing ? controlledTestPurchasing() : controlledTestConfig();
  if (!c || userId && c.approval.ownerId !== userId) throw new OwnerTestError("Controlled Live testing is not authorized or configured.", 503);
  return c;
}
export async function ownerTestPermissions() {
  const [p] = await getPrisma().$queryRaw<{ ready: boolean }[]>`SELECT has_table_privilege(current_user,'public."Order"','INSERT') AND has_table_privilege(current_user,'public."OrderItem"','INSERT') AND has_table_privilege(current_user,'public."PaymentAttempt"','INSERT') AND has_table_privilege(current_user,'public."PaymentAttempt"','UPDATE') AND has_column_privilege(current_user,'public."Inventory"','quantity','UPDATE') AS ready`;
  return p?.ready === true;
}
async function approvedOrder(orderId: string, a: OwnerTestApproval, tx: Pick<Prisma.TransactionClient, "order"> = getPrisma()) {
  const o = await tx.order.findFirst({ where: { id: orderId, userId: a.ownerId, snapshotSealed: true }, include: { items: true, paymentAttempts: true } });
  if (!o || !approvedTestOrder(a, o.userId, o)) throw new OwnerTestError("Approved controlled order not found.", 404);
  return o;
}
export async function ownerTestReadiness(userId: string) {
  const [catalog, permissions] = await Promise.all([getPublicCatalog(), ownerTestPermissions()]);
  const c = controlledTestConfig();
  const candidates = catalog.products.filter(p => p.variants.some(v => v.inventoryStatus === "in-stock")).map(p => ({ name: p.name, slug: p.slug, variants: p.variants.filter(v => v.inventoryStatus === "in-stock").map(v => ({ id: v.id, sku: v.sku, priceMinor: v.priceMinor, currency: v.currency })) }));
  const prior = c?.approval.ownerId === userId ? await getPrisma().order.findFirst({ where: { userId, idempotencyKey: c.approval.approvalId, snapshotSealed: true }, include: { items: true } }) : null;
  const existingOrder = prior && c && approvedTestOrder(c.approval, userId, prior) ? { id: prior.id, status: prior.status, expiresAt: prior.expiresAt.toISOString() } : null;
  return { publicCheckoutEnabled: false, ownerAuthorized: true, approval: c?.approval.ownerId === userId ? c.approval : null, existingOrder, executionEnabled: !!controlledTestPurchasing() && c?.approval.ownerId === userId && permissions, permissionsReady: permissions, candidates, catalogStatus: catalog.status };
}
async function testStore(userId: string) {
  const c = configuration(userId, true);
  if (!await ownerTestPermissions()) throw new OwnerTestError("Controlled-test database permissions require separate approval.", 503);
  const catalog = await getPublicCatalog();
  if (!catalog.products.some(p => p.variants.some(v => v.id === c.approval.variantId && v.sku === c.approval.sku && v.priceMinor === c.approval.unitPriceMinor))) throw new OwnerTestError("Approved product is not currently published.", 409);
  const base = createPrismaOrderStore(getPrisma, async (tx, owner, data) => {
    await assertVerifiedOwner(tx, owner);
    configuration(owner, true);
    if (!approvedTestOrder(c.approval, owner, data.quote)) throw new OwnerTestError("Controlled order exceeds its approval.");
    if (data.shipping.country !== "IN") throw new OwnerTestError("This controlled INR approval supports an Indian address only.", 400);
    data.expiresAt = new Date(Math.min(data.expiresAt.getTime(), Date.parse(c.approval.expiresAt)));
  });
  const store: OrderStore = { ...base, run: (owner, work) => base.run(owner, tx => work({ ...tx, cart: async () => [{ variantId: c.approval.variantId, quantity: 1 }] })) };
  return { c, store };
}
export async function createOwnerTestOrder(userId: string, input: CheckoutInput) {
  const { c, store } = await testStore(userId);
  return createPendingOrder(store, userId, { ...input, idempotencyKey: c.approval.approvalId, saveAddress: false }, (owner, _items, variants) => ownerTestQuote(c.approval, owner, variants));
}
export async function ownerTestCheckout(userId: string) {
  const { c, store } = await testStore(userId);
  return store.run(userId, async tx => ({ quote: ownerTestQuote(c.approval, userId, await tx.variants([c.approval.variantId])), addresses: await tx.addresses(), approvalId: c.approval.approvalId }));
}
const settle = (capture: VerifiedCapture) => settleWithExpiryRecovery(capture, { persist: recordCaptureEvidence, settle: recordVerifiedCapture, reconcile: recordCaptureForReconciliation });
async function storedPayment(userId: string, id: string) {
  const c = configuration(userId), o = await approvedOrder(id, c.approval), attempt = o.paymentAttempts[0];
  if (o.paymentAttempts.length !== 1 || !attempt?.gatewayOrderId || attempt.amountMinor !== o.totalMinor || attempt.currency !== "INR") throw new OwnerTestError("Controlled payment mapping is unavailable.", 409);
  return { commerceOrderId: o.id, gatewayOrderId: attempt.gatewayOrderId, amountMinor: o.totalMinor, currency: "INR" as const };
}
export async function initiateOwnerTest(userId: string, orderId: string) {
  const c = configuration(userId, true);
  if (!await ownerTestPermissions()) throw new OwnerTestError("Controlled-test database permissions require separate approval.", 503);
  await approvedOrder(orderId, c.approval);
  const store = createPrismaPaymentStore(getPrisma, async (tx, owner, id) => { await assertVerifiedOwner(tx, owner); configuration(owner, true); await approvedOrder(id, c.approval, tx); });
  const result = await initiatePayment(store, { createOrder: (n, currency, receipt) => createRazorpayOrder(n, currency, receipt, c.credentials), findOrder: receipt => findRazorpayOrder(receipt, c.credentials) }, userId, orderId);
  if (result.status !== "READY") return result;
  const o = await approvedOrder(orderId, c.approval);
  if (o.status !== "PENDING_PAYMENT" || o.expiresAt.getTime() <= Date.now()) throw new OwnerTestError("Payment window expired. Recover status; do not pay again.", 409);
  return { ...result, mode: "live", keyId: c.credentials.keyId, amountMinor: o.totalMinor, currency: "INR" };
}
export function verifyOwnerTest(input: CheckoutPaymentInput) {
  const c = configuration(input.userId);
  return verifyAndSettleCheckout(input, { keySecret: c.credentials.keySecret, loadPayment: storedPayment, fetchPayment: id => fetchRazorpayPayment(id, c.credentials), settle });
}
export async function recoverOwnerTest(userId: string, id: string) {
  const c = configuration(userId), o = await approvedOrder(id, c.approval), attempt = o.paymentAttempts[0];
  if (o.paymentAttempts.length !== 1 || !attempt || attempt.amountMinor !== o.totalMinor || attempt.currency !== "INR") throw new OwnerTestError("Controlled payment attempt unavailable.", 409);
  if (!attempt.gatewayOrderId && attempt.status === "INITIATING") {
    const found = await findRazorpayOrder(attempt.id, c.credentials);
    if (!found || found.amount !== o.totalMinor || found.currency !== "INR") throw new OwnerTestError("Provider order is not yet reconciled. Do not pay again.", 409);
    await createPrismaPaymentStore(getPrisma).markReady(attempt.id, found.id, found.status === "paid" ? "VERIFICATION_PENDING" : "READY");
  }
  const stored = await storedPayment(userId, id);
  const payments = await fetchRazorpayOrderPayments(stored.gatewayOrderId, c.credentials);
  const captured = payments.filter(p => p.status === "captured" && p.captured === true);
  if (captured.length !== 1) throw new OwnerTestError("Capture is pending or conflicting. Do not pay again.", 409);
  const payment = await fetchRazorpayPayment(captured[0].id, c.credentials);
  if (!verifyCapturedPayment({ ...stored, gatewayPaymentId: captured[0].id }, payment).verified) throw new OwnerTestError("Captured payment requires investigation.", 409);
  return settle({ ...stored, gatewayPaymentId: payment.id });
}
export function ownerTestWebhookDependencies() {
  const c = controlledTestConfig();
  if (!c) return null;
  return { webhookSecret: c.webhookSecret, fetchPayment: (id: string) => fetchRazorpayPayment(id, c.credentials),
    loadOrder: async (gatewayOrderId: string) => {
      const attempt = await getPrisma().paymentAttempt.findUnique({ where: { gatewayOrderId }, select: { orderId: true } });
      if (!attempt) return null;
      try { return await storedPayment(c.approval.ownerId, attempt.orderId); } catch (e) { if (e instanceof OwnerTestError && [403,404].includes(e.status)) return null; throw e; }
    }, settle };
}
