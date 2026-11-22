
-- Razorpay payment attempt foundation.
-- Additive migration: existing orders and USD snapshots unchanged.

CREATE TYPE "PaymentAttemptStatus" AS ENUM (
  'INITIATING',
  'READY',
  'VERIFICATION_PENDING',
  'CAPTURED',
  'FAILED',
  'RECONCILIATION_REQUIRED'
);

CREATE TABLE "PaymentAttempt" (
  "id" UUID NOT NULL,
  "orderId" UUID NOT NULL,
  "gatewayOrderId" VARCHAR(100),
  "gatewayPaymentId" VARCHAR(100),
  "amountMinor" INTEGER NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "status" "PaymentAttemptStatus" NOT NULL DEFAULT 'INITIATING',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  "verifiedAt" TIMESTAMPTZ(3),

  CONSTRAINT "PaymentAttempt_pkey" PRIMARY KEY ("id"),

  CONSTRAINT "PaymentAttempt_amount_check"
    CHECK ("amountMinor" > 0),

  CONSTRAINT "PaymentAttempt_currency_check"
    CHECK ("currency" ~ '^[A-Z]{3}$')
);

CREATE UNIQUE INDEX "PaymentAttempt_gatewayOrderId_key"
  ON "PaymentAttempt"("gatewayOrderId");

CREATE UNIQUE INDEX "PaymentAttempt_gatewayPaymentId_key"
  ON "PaymentAttempt"("gatewayPaymentId");

CREATE INDEX "PaymentAttempt_orderId_status_idx"
  ON "PaymentAttempt"("orderId", "status");

CREATE UNIQUE INDEX "PaymentAttempt_orderId_key"
  ON "PaymentAttempt"("orderId");  

ALTER TABLE "PaymentAttempt"
  ADD CONSTRAINT "PaymentAttempt_orderId_fkey"
  FOREIGN KEY ("orderId")
  REFERENCES "Order"("id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;
