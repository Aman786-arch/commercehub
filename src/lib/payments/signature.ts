
import { createHmac, timingSafeEqual } from "node:crypto";

function validSignature(value: string): boolean {
  return /^[a-fA-F0-9]{64}$/.test(value);
}

function compareSignature(
  message: string | Buffer,
  signature: string,
  secret: string
): boolean {
  if (
    typeof secret !== "string" ||
    !secret ||
    !validSignature(signature)
  ) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(message)
    .digest();

  const received = Buffer.from(signature, "hex");

  return (
    expected.length === received.length &&
    timingSafeEqual(expected, received)
  );
}

// Used for the Razorpay Checkout success callback.
// orderId MUST come from the stored PaymentAttempt.
export function verifyCheckoutSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string
): boolean {
  if (
    !/^order_[A-Za-z0-9]+$/.test(orderId) ||
    !/^pay_[A-Za-z0-9]+$/.test(paymentId)
  ) {
    return false;
  }

  return compareSignature(
    `${orderId}|${paymentId}`,
    signature,
    keySecret
  );
}

// Used for Razorpay webhook requests.
// Pass the ORIGINAL raw request body, never parsed JSON.
// webhookSecret is separate from the API key secret.
export function verifyWebhookSignature(
  rawBody: Buffer,
  signature: string,
  webhookSecret: string
): boolean {
  return (
    Buffer.isBuffer(rawBody) &&
    compareSignature(rawBody, signature, webhookSecret)
  );
}
