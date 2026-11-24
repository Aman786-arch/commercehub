
import { getPrisma } from "@/lib/prisma";
import { paymentsEnabled } from "@/lib/payments/feature";
import { paymentCredentials } from "@/lib/payments/configuration";
import { ownerTestWebhookDependencies } from "@/lib/payments/owner-test-server";
import { fetchRazorpayPayment } from "@/lib/payments/razorpay";
import {
  recordVerifiedCapture,
  recordCaptureForReconciliation,
  recordCaptureEvidence,
} from "@/lib/payments/prisma-settlement";
import { settleWithExpiryRecovery } from "@/lib/payments/settlement-recovery";
import { verifyWebhookSignature } from "@/lib/payments/signature";
import { consumeAuthLimit } from "@/lib/auth/server";

import {
  processPaymentWebhook,
  WebhookError,
} from "@/lib/payments/webhook";

const MAX_WEBHOOK_BYTES = 65536;

async function readRawBody(request: Request): Promise<Buffer> {
  const length = request.headers.get("content-length");

  if (
    length !== null &&
    (!/^\d+$/.test(length) ||
      Number(length) > MAX_WEBHOOK_BYTES)
  ) {
    throw new WebhookError("Webhook too large.", 413);
  }

  const reader = request.body?.getReader();

  if (!reader) {
    throw new WebhookError("Missing webhook body.");
  }

  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      total += value.byteLength;

      if (total > MAX_WEBHOOK_BYTES) {
        await reader.cancel();
        throw new WebhookError("Webhook too large.", 413);
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(
    chunks.map((chunk) => Buffer.from(chunk)),
    total
  );
}

export async function POST(request: Request) {
  const controlled = paymentsEnabled() ? null : ownerTestWebhookDependencies();
  // Do not activate before database integration tests.
  if (!paymentsEnabled() && !controlled) {
    return Response.json(
      { error: "Payments unavailable." },
      { status: 503 }
    );
  }

  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;

  let configured = false;
  try { if (!controlled) paymentCredentials(); configured = !!secret; } catch { /* Fail closed before reading the body or using the database. */ }
  if (!configured || !secret) {
    return Response.json(
      { error: "Webhook unavailable." },
      { status: 503 }
    );
  }

  const signature =
    request.headers.get("x-razorpay-signature") ?? "";

  if (!/^[a-fA-F0-9]{64}$/.test(signature)) {
    return Response.json(
      { error: "Invalid webhook signature." },
      { status: 401 }
    );
  }

  try {
    const rawBody = await readRawBody(request);
    // Verify raw bytes before using the persistent throttle. Forged callbacks
    // cannot exhaust the quota reserved for authenticated provider deliveries.
    if (!verifyWebhookSignature(rawBody, signature, secret)) throw new WebhookError("Invalid webhook signature.", 401);
    const limit = await consumeAuthLimit("payments:webhook:verified", { window: 60, max: 600 });
    if (!limit.allowed) return Response.json({ error: "Webhook processing rate limited." }, { status: 429, headers: { "Retry-After": String(limit.retryAfter ?? 60), "Cache-Control": "no-store" } });

    const result = await processPaymentWebhook(
      rawBody,
      signature,
      controlled ?? {
        webhookSecret: secret,
        fetchPayment: fetchRazorpayPayment,

        loadOrder: async (gatewayOrderId) => {
          const attempt = await getPrisma()
            .paymentAttempt.findUnique({
              where: { gatewayOrderId },
              select: {
                orderId: true,
                gatewayOrderId: true,
                amountMinor: true,
                currency: true,
                order: {
                  select: {
                    snapshotSealed: true,
                    totalMinor: true,
                    currency: true,
                  },
                },
              },
            });

          if (
            !attempt ||
            !attempt.order.snapshotSealed ||
            attempt.amountMinor !==
              attempt.order.totalMinor ||
            attempt.currency !==
              attempt.order.currency ||
            !attempt.gatewayOrderId
          ) {
            return null;
          }

          return {
            commerceOrderId: attempt.orderId,
            gatewayOrderId: attempt.gatewayOrderId,
            amountMinor: attempt.amountMinor,
            currency: attempt.currency,
          };
        },

        settle: (capture) =>
          settleWithExpiryRecovery(capture, {
            persist: recordCaptureEvidence,
            settle: recordVerifiedCapture,
            reconcile: recordCaptureForReconciliation,
          }),
      }
    );

    return Response.json(
      { received: true, status: result },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );
  } catch (error) {
    if (
      error instanceof WebhookError &&
      error.status < 500
    ) {
      return Response.json(
        { error: error.message },
        { status: error.status }
      );
    }

    // Non-2xx permits Razorpay to retry the event.
    // Do not acknowledge failed settlement as completed.
    console.error(
      "Payment webhook processing requires retry/review."
    );

    return Response.json(
      { error: "Webhook processing unavailable." },
      { status: 503 }
    );
  }
}
