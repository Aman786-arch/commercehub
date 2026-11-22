
export type SettlementInput = {
  paymentVerified: boolean;
  orderStatus: "PENDING_PAYMENT" | "PAID" | "CANCELLED" | "FULFILLED";
  sameRecordedPayment: boolean;
  expired: boolean;
  stockAvailable: boolean;
};

export type SettlementDecision =
  | "SETTLE"
  | "ALREADY_SETTLED"
  | "RECONCILIATION_REQUIRED"
  | "REJECT_UNVERIFIED"
  | "PAYMENT_CONFLICT";

export function decideSettlement(
  input: SettlementInput
): SettlementDecision {
  // Never settle unverified payment evidence.
  if (!input.paymentVerified) {
    return "REJECT_UNVERIFIED";
  }

  // A paid order must never deduct inventory twice.
  if (
    input.orderStatus === "PAID" ||
    input.orderStatus === "FULFILLED"
  ) {
    return input.sameRecordedPayment
      ? "ALREADY_SETTLED"
      : "PAYMENT_CONFLICT";
  }

  // Captured money for a cancelled or expired order
  // needs manual reconciliation/refund.
  if (input.orderStatus === "CANCELLED" || input.expired) {
    return "RECONCILIATION_REQUIRED";
  }

  // Customer paid but inventory is unavailable.
  if (!input.stockAvailable) {
    return "RECONCILIATION_REQUIRED";
  }

  return "SETTLE";
}
