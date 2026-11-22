import { COMMERCE_CURRENCY } from "@/lib/commerce-currency";

export type PaymentAttempt = {
  id: string;
  gatewayOrderId: string | null;
  amountMinor: number;
  currency: string;
  status:
  | "INITIATING"
  | "READY"
  | "VERIFICATION_PENDING"
  | "CAPTURED"
  | "FAILED"
  | "RECONCILIATION_REQUIRED";
};

export interface PaymentStore {
  // Must atomically reserve one attempt per eligible order.
  reserve(
  userId: string,
  orderId: string
): Promise<PaymentAttempt & { newlyCreated: boolean }>;

  // Must reject conflicts and persist the mapping atomically.
  markReady(
    attemptId: string,
    gatewayOrderId: string,
    status?: "READY" | "VERIFICATION_PENDING"
  ): Promise<void>;
}

export interface PaymentGateway {
  findOrder?: (receipt: string) => Promise<{ id: string; amount: number; currency: string; status: string } | null>;
  createOrder(
    amountMinor: number,
    currency: string,
    receipt: string
  ): Promise<{
    id: string;
    amount: number;
    currency: string;
    status: string;
  }>;
}


export async function initiatePayment(
  store: PaymentStore,
  gateway: PaymentGateway,
  userId: string,
  orderId: string
) {
  const attempt = await store.reserve(userId, orderId);
  if (attempt.currency !== COMMERCE_CURRENCY || !Number.isSafeInteger(attempt.amountMinor) || attempt.amountMinor < 100) throw new Error("PAYMENT_SNAPSHOT_MISMATCH");

  // A previously created, ready-to-pay gateway order is reusable.
  if (attempt.status === "READY" && attempt.gatewayOrderId && /^order_[A-Za-z0-9]{1,94}$/.test(attempt.gatewayOrderId)) {
    return {
      status: "READY" as const,
      gatewayOrderId: attempt.gatewayOrderId,
    };
  }

  // An existing INITIATING attempt may have reached Razorpay.
  // Never automatically repeat an uncertain gateway request.
  if (!attempt.newlyCreated) {
    if (attempt.status === "INITIATING" && !attempt.gatewayOrderId && gateway.findOrder) {
      try {
        const found = await gateway.findOrder(attempt.id);
        if (found && /^order_[A-Za-z0-9]{1,94}$/.test(found.id) && found.amount === attempt.amountMinor &&
            found.currency === COMMERCE_CURRENCY && ["created", "attempted", "paid"].includes(found.status)) {
          await store.markReady(attempt.id, found.id, found.status === "paid" ? "VERIFICATION_PENDING" : "READY");
          if (found.status !== "paid") return { status: "READY" as const, gatewayOrderId: found.id };
        }
      } catch { /* Remain uncertain; never repeat POST /orders. */ }
    }
    return {
      status: "PENDING_RECONCILIATION" as const,
      attemptId: attempt.id,
    };
  }

  // Only the request that first reserved this attempt may
  // create its Razorpay order.
  try {
    const order = await gateway.createOrder(
      attempt.amountMinor,
      attempt.currency,
      attempt.id
    );

    if (
      !/^order_[a-zA-Z0-9]+$/.test(order.id) ||
      order.amount !== attempt.amountMinor ||
      order.currency !== attempt.currency ||
      order.status !== "created"
    ) {
      throw new Error("INVALID_GATEWAY_ORDER");
    }

    await store.markReady(attempt.id, order.id);

    return {
      status: "READY" as const,
      gatewayOrderId: order.id,
    };
  } catch {
    // The gateway may have created an order before the error.
    // Leave the reservation for explicit reconciliation.
    return {
      status: "PENDING_RECONCILIATION" as const,
      attemptId: attempt.id,
    };
  }
}

