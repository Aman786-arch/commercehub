import { COMMERCE_CURRENCY } from "@/lib/commerce-currency";

import "server-only";

import type { PrismaClient } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/prisma";
import type { PaymentStore } from "./service";

export function createPrismaPaymentStore(database: () => PrismaClient, authorize?: (tx: import("@/generated/prisma/client").Prisma.TransactionClient, userId: string, orderId: string) => Promise<void>): PaymentStore { return {
  async reserve(userId, orderId) {
    return database().$transaction(async (tx) => {
      // Serialize payment initiation for the same order.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id"
        FROM "Order"
        WHERE "id" = CAST(${orderId} AS uuid)
          AND "userId" = CAST(${userId} AS uuid)
        FOR UPDATE
      `;

      if (locked.length !== 1) {
        throw new Error("PAYMENT_ORDER_UNAVAILABLE");
      }
      if (authorize) await authorize(tx, userId, orderId);

      const order = await tx.order.findFirst({
        where: {
          id: orderId,
          userId,
          snapshotSealed: true,
        },
        select: {
          status: true,
          expiresAt: true,
          totalMinor: true,
          currency: true,
        },
      });

      if (
        !order ||
        order.status !== "PENDING_PAYMENT" ||
        order.expiresAt <= new Date() ||
        order.currency !== COMMERCE_CURRENCY ||
        !Number.isSafeInteger(order.totalMinor) ||
        order.totalMinor < 100
      ) {
        throw new Error("PAYMENT_ORDER_UNAVAILABLE");
      }

      // Existing reservation is never recreated.
      const existing = await tx.paymentAttempt.findUnique({
        where: { orderId },
      });

      if (existing) {
        if (
          existing.amountMinor !== order.totalMinor ||
          existing.currency !== order.currency
        ) {
          throw new Error("PAYMENT_SNAPSHOT_MISMATCH");
        }

        return {
          id: existing.id,
          gatewayOrderId: existing.gatewayOrderId,
          amountMinor: existing.amountMinor,
          currency: existing.currency,
          status: existing.status,
          newlyCreated: false,
        };
      }

      const attempt = await tx.paymentAttempt.create({
        data: {
          orderId,
          amountMinor: order.totalMinor,
          currency: order.currency,
          status: "INITIATING",
        },
      });

      return {
        id: attempt.id,
        gatewayOrderId: attempt.gatewayOrderId,
        amountMinor: attempt.amountMinor,
        currency: attempt.currency,
        status: attempt.status,
        newlyCreated: true,
      };
    });
  },

  async markReady(attemptId, gatewayOrderId, status = "READY") {
    if (!/^order_[a-zA-Z0-9]+$/.test(gatewayOrderId)) {
      throw new Error("INVALID_GATEWAY_ORDER");
    }

    const result = await database().paymentAttempt.updateMany({
      where: {
        id: attemptId,
        status: "INITIATING",
        gatewayOrderId: null,
      },
      data: {
        status,
        gatewayOrderId,
      },
    });

    if (result.count !== 1 && !await database().paymentAttempt.findFirst({ where: {
      id: attemptId, gatewayOrderId, status: { in: [status, "VERIFICATION_PENDING", "CAPTURED", "RECONCILIATION_REQUIRED"] },
    } })) {
      throw new Error("PAYMENT_ATTEMPT_CONFLICT");
    }
  },
};
}
export const prismaPaymentStore = createPrismaPaymentStore(getPrisma);
