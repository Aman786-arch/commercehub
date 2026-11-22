import { settlementCurrency, type SettlementCurrency } from "@/lib/commerce-currency";

import { verifyCheckoutSignature } from "./signature";
import { verifyCapturedPayment } from "./verification";
import type { RazorpayPayment } from "./razorpay";
import type {
  SettlementResult,
  VerifiedCapture,
} from "./prisma-settlement";

export type StoredPayment = {
  commerceOrderId: string;
  gatewayOrderId: string;
  amountMinor: number;
  currency: SettlementCurrency;
};

export type CheckoutPaymentInput = {
  userId: string;
  commerceOrderId: string;
  gatewayPaymentId: string;
  signature: string;
};

export type VerificationDependencies = {
  // Must enforce order ownership on the server.
  loadPayment: (
    userId: string,
    commerceOrderId: string
  ) => Promise<StoredPayment | null>;

  fetchPayment: (
    paymentId: string
  ) => Promise<RazorpayPayment>;

  settle: (
    capture: VerifiedCapture
  ) => Promise<SettlementResult>;

  keySecret: string;
};

export async function verifyAndSettleCheckout(
  input: CheckoutPaymentInput,
  deps: VerificationDependencies
): Promise<SettlementResult> {
  // Never take amounts or gateway order IDs
  // directly from the customer's browser.
  const stored = await deps.loadPayment(
    input.userId,
    input.commerceOrderId
  );

  if (
    !stored ||
    stored.commerceOrderId !== input.commerceOrderId ||
    !/^order_[A-Za-z0-9]+$/.test(stored.gatewayOrderId) ||
    !Number.isSafeInteger(stored.amountMinor) ||
    stored.amountMinor <= 0 ||
    !settlementCurrency(stored.currency)
  ) {
    throw new Error("PAYMENT_NOT_FOUND");
  }

  // Validate Checkout signature using the STORED order ID.
  const signatureValid = verifyCheckoutSignature(
    stored.gatewayOrderId,
    input.gatewayPaymentId,
    input.signature,
    deps.keySecret
  );

  if (!signatureValid) {
    throw new Error("INVALID_PAYMENT_SIGNATURE");
  }

  // Independently fetch the actual payment from Razorpay.
  const payment = await deps.fetchPayment(
    input.gatewayPaymentId
  );

  const result = verifyCapturedPayment(
    {
      gatewayOrderId: stored.gatewayOrderId,
      gatewayPaymentId: input.gatewayPaymentId,
      amountMinor: stored.amountMinor,
      currency: stored.currency,
    },
    payment
  );

  if (!result.verified) {
    throw new Error(result.reason);
  }

  // Only validated captured payments reach settlement.
  return deps.settle({
    commerceOrderId: stored.commerceOrderId,
    gatewayOrderId: stored.gatewayOrderId,
    gatewayPaymentId: payment.id,
    amountMinor: stored.amountMinor,
    currency: stored.currency,
  });
}
