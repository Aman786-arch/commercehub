
import "server-only";
import { settlementCurrency, type SettlementCurrency } from "@/lib/commerce-currency";

import { getPrisma } from "@/lib/prisma";

function assertCapture(capture: VerifiedCapture) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(capture.commerceOrderId) ||
      !/^order_[A-Za-z0-9]{1,94}$/.test(capture.gatewayOrderId) ||
      !/^pay_[A-Za-z0-9]{1,96}$/.test(capture.gatewayPaymentId) ||
      !settlementCurrency(capture.currency) || !Number.isSafeInteger(capture.amountMinor) || capture.amountMinor <= 0) {
    throw new Error("PAYMENT_EVIDENCE_MISMATCH");
  }
}

export type VerifiedCapture = {
  commerceOrderId: string;
  gatewayOrderId: string;
  gatewayPaymentId: string;
  amountMinor: number;
  currency: SettlementCurrency;
};

export type SettlementResult =
  | "PAID"
  | "ALREADY_SETTLED"
  | "RECONCILIATION_REQUIRED";

export async function recordVerifiedCapture(
  capture: VerifiedCapture,
  database?: ReturnType<typeof getPrisma>
): Promise<SettlementResult> {
  assertCapture(capture);
  database ??= getPrisma();
  // IMPORTANT: Only trusted server code may call this.
  // The caller must first verify the Razorpay signature
  // and fetch/validate captured payment details from Razorpay.

  return database.$transaction(async (tx) => {
    // Serialize settlement against changes to this order.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Order"
      WHERE "id" = CAST(${capture.commerceOrderId} AS uuid)
      FOR UPDATE
    `;

    if (locked.length !== 1) {
      throw new Error("PAYMENT_ORDER_NOT_FOUND");
    }

    const order = await tx.order.findUnique({
      where: { id: capture.commerceOrderId },
      include: {
        items: {
          select: {
            variantId: true,
            quantity: true,
          },
          orderBy: { variantId: "asc" },
        },
      },
    });

    const attempt = await tx.paymentAttempt.findUnique({
      where: { orderId: capture.commerceOrderId },
    });

    if (!order || !attempt) {
      throw new Error("PAYMENT_ATTEMPT_NOT_FOUND");
    }

    // Match against immutable CommerceHub payment data.
    if (
      !order.snapshotSealed ||
      order.totalMinor !== capture.amountMinor ||
      order.currency !== capture.currency ||
      attempt.amountMinor !== capture.amountMinor ||
      attempt.currency !== capture.currency ||
      attempt.gatewayOrderId !== capture.gatewayOrderId
    ) {
      throw new Error("PAYMENT_EVIDENCE_MISMATCH");
    }

    if (
      attempt.gatewayPaymentId &&
      attempt.gatewayPaymentId !== capture.gatewayPaymentId
    ) {
      throw new Error("PAYMENT_ID_CONFLICT");
    }

    // Already settled: never deduct inventory twice.
    if (
      order.status === "PAID" ||
      order.status === "FULFILLED"
    ) {
      if (order.paymentReference !== capture.gatewayPaymentId) {
        throw new Error("PAYMENT_ID_CONFLICT");
      }

      return "ALREADY_SETTLED";
    }

    const verifiedAt = new Date();

    async function reconcile(): Promise<SettlementResult> {
      await tx.paymentAttempt.update({
        where: { id: attempt!.id },
        data: {
          gatewayPaymentId: capture.gatewayPaymentId,
          verifiedAt,
          status: "RECONCILIATION_REQUIRED",
        },
      });

      return "RECONCILIATION_REQUIRED";
    }

    // An expired or cancelled order cannot be settled.
    const deadline = await tx.$queryRaw<{ expired: boolean }[]>`
        SELECT clock_timestamp() >= "expiresAt" AS expired
        FROM "Order"
        WHERE "id" = CAST(${capture.commerceOrderId} AS uuid)
    `;

    if (
    order.status !== "PENDING_PAYMENT" ||
    deadline[0]?.expired !== false ||
    attempt.status === "RECONCILIATION_REQUIRED"
    ) {
    return reconcile();
    }

    if (!order.items.length) {
      return reconcile();
    }

    // Lock inventory rows in a stable order.
    // Other inventory updates must also respect these locks.
    for (const item of order.items) {
      const rows = await tx.$queryRaw<
        { quantity: number }[]
      >`
        SELECT "quantity"
        FROM "Inventory"
        WHERE "variantId" = CAST(${item.variantId} AS uuid)
        FOR UPDATE
      `;

      if (
        rows.length !== 1 ||
        rows[0].quantity < item.quantity
      ) {
        return reconcile();
      }
    }

    // All required stock is locked and available.
    // Every deduction and the order transition share
    // this transaction: failure rolls everything back.
    for (const item of order.items) {
      const result = await tx.inventory.updateMany({
        where: {
          variantId: item.variantId,
          quantity: { gte: item.quantity },
        },
        data: {
          quantity: { decrement: item.quantity },
        },
      });

      if (result.count !== 1) {
        throw new Error("INVENTORY_CHANGED");
      }
    }

    await tx.order.update({
      where: { id: order.id },
      data: {
        status: "PAID",
        version: { increment: 1 },
        activeCheckoutKey: null,
        paymentReference: capture.gatewayPaymentId,
        paymentVerifiedAt: verifiedAt,
        inventoryCommittedAt: verifiedAt,
      },
    });

    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: {
        gatewayPaymentId: capture.gatewayPaymentId,
        verifiedAt,
        status: "CAPTURED",
      },
    });

    return "PAID";
  }, {
    isolationLevel: "ReadCommitted",
    maxWait: 5_000,
    timeout: 20_000,
  });
}

export async function recordCaptureForReconciliation(
  capture: VerifiedCapture,
  database?: ReturnType<typeof getPrisma>
): Promise<SettlementResult> {
  assertCapture(capture);
  database ??= getPrisma();
  // Only call this after server-side verification
  // of an actually captured Razorpay payment.

  return database.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id"
      FROM "Order"
      WHERE "id" = CAST(${capture.commerceOrderId} AS uuid)
      FOR UPDATE
    `;

    if (locked.length !== 1) {
      throw new Error("PAYMENT_ORDER_NOT_FOUND");
    }

    const order = await tx.order.findUniqueOrThrow({
      where: { id: capture.commerceOrderId },
    });

    const attempt = await tx.paymentAttempt.findUnique({
      where: { orderId: capture.commerceOrderId },
    });

    if (!attempt) {
      throw new Error("PAYMENT_ATTEMPT_NOT_FOUND");
    }

    if (
      !order.snapshotSealed ||
      order.currency !== capture.currency ||
      order.totalMinor !== capture.amountMinor ||
      attempt.currency !== capture.currency ||
      attempt.amountMinor !== capture.amountMinor ||
      attempt.gatewayOrderId !== capture.gatewayOrderId
    ) {
      throw new Error("PAYMENT_EVIDENCE_MISMATCH");
    }

    if (
      attempt.gatewayPaymentId &&
      attempt.gatewayPaymentId !== capture.gatewayPaymentId
    ) {
      throw new Error("PAYMENT_ID_CONFLICT");
    }

    if (
      order.status === "PAID" ||
      order.status === "FULFILLED"
    ) {
      if (
        order.paymentReference !== capture.gatewayPaymentId
      ) {
        throw new Error("PAYMENT_ID_CONFLICT");
      }

      return "ALREADY_SETTLED";
    }

    await tx.paymentAttempt.update({
      where: { id: attempt.id },
      data: {
        gatewayPaymentId: capture.gatewayPaymentId,
        verifiedAt: new Date(),
        status: "RECONCILIATION_REQUIRED",
      },
    });

    return "RECONCILIATION_REQUIRED";
  }, {
    isolationLevel: "ReadCommitted",
    maxWait: 5_000,
    timeout: 20_000,
  });
}

// Durable capture inbox using the existing unique attempt/order/payment fields.
// Call ONLY after signature + authoritative captured-payment verification.
// Commit this separately before settlement: a later rollback cannot erase it.
export async function recordCaptureEvidence(capture: VerifiedCapture, database?: ReturnType<typeof getPrisma>): Promise<void> {
  assertCapture(capture);
  database ??= getPrisma();
  await database.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id=CAST(${capture.commerceOrderId} AS uuid) FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: capture.commerceOrderId } });
    const attempt = await tx.paymentAttempt.findUnique({ where: { orderId: capture.commerceOrderId } });
    if (!order || !attempt || !order.snapshotSealed || order.currency !== capture.currency ||
        order.totalMinor !== capture.amountMinor || attempt.amountMinor !== capture.amountMinor ||
        attempt.currency !== capture.currency || attempt.gatewayOrderId !== capture.gatewayOrderId) throw new Error("PAYMENT_EVIDENCE_MISMATCH");
    if ((attempt.gatewayPaymentId && attempt.gatewayPaymentId !== capture.gatewayPaymentId) ||
        (order.paymentReference && order.paymentReference !== capture.gatewayPaymentId)) throw new Error("PAYMENT_ID_CONFLICT");
    if (attempt.verifiedAt) return; // Duplicate delivery must not regress terminal state.
    await tx.paymentAttempt.update({ where: { id: attempt.id }, data: {
      gatewayPaymentId: capture.gatewayPaymentId, verifiedAt: new Date(), status: "VERIFICATION_PENDING",
    } });
  }, { isolationLevel: "ReadCommitted", maxWait: 5000, timeout: 20000 });
}
