
import "server-only";
import { settlementCurrency } from "@/lib/commerce-currency";

import { getPrisma } from "@/lib/prisma";
import { fetchRazorpayPayment, fetchRazorpayOrderPayments, findRazorpayOrder } from "./razorpay";
import { prismaPaymentStore } from "./prisma-store";
import { verifyCapturedPayment } from "./verification";
import type { SettlementResult } from "./prisma-settlement";
import {
  recordVerifiedCapture,
  recordCaptureForReconciliation,
  recordCaptureEvidence,
} from "./prisma-settlement";

import { settleWithExpiryRecovery } from "./settlement-recovery";
import type {
  VerificationDependencies,
  StoredPayment,
} from "./checkout-verification";

async function loadStoredPayment(
  userId: string,
  commerceOrderId: string
): Promise<StoredPayment | null> {
  // Validate identifiers before passing them to Prisma.
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuid.test(userId) || !uuid.test(commerceOrderId)) {
    return null;
  }

  const order = await getPrisma().order.findFirst({
    where: {
      id: commerceOrderId,
      userId,
      snapshotSealed: true,
    },
    select: {
      id: true,
      totalMinor: true,
      currency: true,
      paymentAttempts: {
        select: {
          gatewayOrderId: true,
          amountMinor: true,
          currency: true,
        },
        take: 1,
      },
    },
  });

  if (!order || !settlementCurrency(order.currency)) {
    return null;
  }

  const attempt = order.paymentAttempts[0];

  if (
    !attempt?.gatewayOrderId ||
    attempt.amountMinor !== order.totalMinor ||
    attempt.currency !== order.currency
  ) {
    return null;
  }

  return {
    commerceOrderId: order.id,
    gatewayOrderId: attempt.gatewayOrderId,
    amountMinor: order.totalMinor,
    currency: order.currency,
  };
}

export function checkoutVerificationDependencies():
  VerificationDependencies {
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (
    !process.env.RAZORPAY_KEY_ID?.startsWith("rzp_test_") ||
    !keySecret
  ) {
    throw new Error("PAYMENT_CONFIGURATION_UNAVAILABLE");
  }

  return {
    keySecret,
    loadPayment: loadStoredPayment,
    fetchPayment: fetchRazorpayPayment,
    settle: (capture) =>
        settleWithExpiryRecovery(capture, {
            persist: recordCaptureEvidence,
            settle: recordVerifiedCapture,
            reconcile: recordCaptureForReconciliation,
        }),
  };
}

// Recovery accepts only the authenticated owner's order ID, never browser
// amounts/payment IDs. Re-fetch provider state even for durable local evidence.
export async function recoverOwnedPayment(userId: string, orderId: string): Promise<SettlementResult> {
  // Ownership before *any* provider read, including lost order-create responses.
  const owned = await getPrisma().order.findFirst({ where: { id: orderId, userId, snapshotSealed: true, currency: { in: ["INR", "USD"] } }, select: { totalMinor: true, currency: true } });
  if (!owned) throw new Error("PAYMENT_NOT_FOUND");
  let attempt = await getPrisma().paymentAttempt.findUnique({ where: { orderId } });
  if (!attempt || attempt.amountMinor !== owned.totalMinor || attempt.currency !== owned.currency) throw new Error("PAYMENT_RECOVERY_UNAVAILABLE");
  if (!attempt.gatewayOrderId && attempt.status === "INITIATING") {
    const found = await findRazorpayOrder(attempt.id);
    if (!found || found.amount !== owned.totalMinor || found.currency !== owned.currency) throw new Error("PAYMENT_RECOVERY_UNAVAILABLE");
    await prismaPaymentStore.markReady(attempt.id, found.id, found.status === "paid" ? "VERIFICATION_PENDING" : "READY");
    attempt = await getPrisma().paymentAttempt.findUniqueOrThrow({ where: { orderId } });
  }
  const stored = await loadStoredPayment(userId, orderId);
  if (!stored) throw new Error("PAYMENT_NOT_FOUND");
  const deps = checkoutVerificationDependencies();
  let paymentId = attempt.gatewayPaymentId;
  if (!paymentId) {
    const payments = await fetchRazorpayOrderPayments(stored.gatewayOrderId);
    const captured = payments.filter(p => p && p.status === "captured" && p.captured === true && typeof p.id === "string" && /^pay_[A-Za-z0-9]{1,96}$/.test(p.id));
    if (captured.length !== 1) throw new Error("PAYMENT_RECOVERY_UNAVAILABLE");
    paymentId = captured[0].id;
  }
  const payment = await deps.fetchPayment(paymentId);
  const verified = verifyCapturedPayment({ ...stored, gatewayPaymentId: paymentId }, payment);
  if (!verified.verified) throw new Error(verified.reason);
  return deps.settle({ ...stored, gatewayPaymentId: payment.id });
}
