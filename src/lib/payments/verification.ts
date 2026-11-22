import { settlementCurrency } from "@/lib/commerce-currency";

import type { RazorpayPayment } from "./razorpay";

export type PaymentEvidence = {
  gatewayOrderId: string;
  gatewayPaymentId: string;
  amountMinor: number;
  currency: string;
};

export type PaymentVerification =
  | { verified: true; paymentId: string }
  | { verified: false; reason: string };

export function verifyCapturedPayment(
  evidence: PaymentEvidence,
  payment: RazorpayPayment
): PaymentVerification {
  if (!Number.isSafeInteger(evidence.amountMinor) || evidence.amountMinor <= 0 ||
      !/^order_[A-Za-z0-9]{1,94}$/.test(evidence.gatewayOrderId) ||
      !/^pay_[A-Za-z0-9]{1,96}$/.test(evidence.gatewayPaymentId)) {
    return { verified: false, reason: "PAYMENT_AMOUNT_MISMATCH" };
  }
  if (
    payment.id !== evidence.gatewayPaymentId ||
    payment.order_id !== evidence.gatewayOrderId
  ) {
    return { verified: false, reason: "PAYMENT_ID_MISMATCH" };
  }

  if (
    payment.amount !== evidence.amountMinor ||
    payment.currency !== evidence.currency ||
    !settlementCurrency(evidence.currency)
  ) {
    return { verified: false, reason: "PAYMENT_AMOUNT_MISMATCH" };
  }

  if (
    payment.status !== "captured" ||
    payment.captured !== true
  ) {
    return { verified: false, reason: "PAYMENT_NOT_CAPTURED" };
  }

  return {
    verified: true,
    paymentId: payment.id,
  };
}
