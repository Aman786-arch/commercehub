import { settlementCurrency } from "@/lib/commerce-currency";

import { verifyWebhookSignature } from "./signature";
import { verifyCapturedPayment } from "./verification";

import type { RazorpayPayment } from "./razorpay";
import type {
  VerifiedCapture,
  SettlementResult,
} from "./prisma-settlement";

export class WebhookError extends Error {
  constructor(
    message: string,
    public readonly status = 400
  ) {
    super(message);
  }
}

export type WebhookOrder = {
  commerceOrderId: string;
  gatewayOrderId: string;
  amountMinor: number;
  currency: string;
};

export type WebhookDependencies = {
  webhookSecret: string;

  loadOrder: (
    gatewayOrderId: string
  ) => Promise<WebhookOrder | null>;

  fetchPayment: (
    paymentId: string
  ) => Promise<RazorpayPayment>;

  settle: (
    capture: VerifiedCapture
  ) => Promise<SettlementResult>;
};

export async function processPaymentWebhook(
  rawBody: Buffer,
  signature: string,
  deps: WebhookDependencies
): Promise<"IGNORED" | SettlementResult> {
  if (
    !verifyWebhookSignature(
      rawBody,
      signature,
      deps.webhookSecret
    )
  ) {
    throw new WebhookError(
      "Invalid webhook signature.",
      401
    );
  }

  let payload: unknown;

  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new WebhookError("Invalid webhook JSON.");
  }

  if (!payload || typeof payload !== "object") {
    throw new WebhookError("Invalid webhook payload.");
  }

  if (
    !("event" in payload) ||
    typeof payload.event !== "string"
  ) {
    throw new WebhookError("Invalid webhook event.");
  }

  // This handler processes captured payments only.
  if (payload.event !== "payment.captured") {
    return "IGNORED";
  }

  if (
    !("payload" in payload) ||
    !payload.payload ||
    typeof payload.payload !== "object" ||
    !("payment" in payload.payload) ||
    !payload.payload.payment ||
    typeof payload.payload.payment !== "object" ||
    !("entity" in payload.payload.payment)
  ) {
    throw new WebhookError("Invalid payment payload.");
  }

  const entity = payload.payload.payment.entity;

  if (
    !entity ||
    typeof entity !== "object" ||
    !("id" in entity) ||
    typeof entity.id !== "string" ||
    !/^pay_[A-Za-z0-9]+$/.test(entity.id) ||
    !("order_id" in entity) ||
    typeof entity.order_id !== "string" ||
    !/^order_[A-Za-z0-9]+$/.test(entity.order_id)
  ) {
    throw new WebhookError("Invalid payment reference.");
  }

  // Match the signed notification to a stored order before provider access.
  // The fetched capture must still independently match both stored and event IDs.
  const stored = await deps.loadOrder(entity.order_id);

  if (!stored) {
    // Do not acknowledge a captured payment that
    // cannot yet be matched to a CommerceHub order.
    throw new WebhookError(
      "Payment requires investigation.",
      503
    );
  }
  const payment = await deps.fetchPayment(entity.id);

  const verified = verifyCapturedPayment(
    {
      gatewayOrderId: stored.gatewayOrderId,
      gatewayPaymentId: entity.id,
      amountMinor: stored.amountMinor,
      currency: stored.currency,
    },
    payment
  );

  if (
    !verified.verified ||
    entity.order_id !== payment.order_id ||
    !settlementCurrency(stored.currency)
  ) {
    throw new WebhookError(
      "Payment requires investigation.",
      503
    );
  }

  return deps.settle({
    commerceOrderId: stored.commerceOrderId,
    gatewayOrderId: stored.gatewayOrderId,
    gatewayPaymentId: payment.id,
    amountMinor: stored.amountMinor,
    currency: stored.currency,
  });
}
