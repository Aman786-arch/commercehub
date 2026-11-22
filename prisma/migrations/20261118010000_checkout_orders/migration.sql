-- Generated offline. Review only: NOT applied. Existing tables/data unchanged.
BEGIN;

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('PENDING_PAYMENT', 'PAID', 'CANCELLED', 'FULFILLED');

-- CreateTable
CREATE TABLE "Address" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "fullName" VARCHAR(100) NOT NULL,
    "line1" VARCHAR(200) NOT NULL,
    "line2" VARCHAR(200),
    "city" VARCHAR(100) NOT NULL,
    "region" VARCHAR(100) NOT NULL,
    "postalCode" VARCHAR(12) NOT NULL,
    "country" CHAR(2) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Address_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "quoteHash" VARCHAR(64) NOT NULL,
    "activeCheckoutKey" VARCHAR(64),
    "status" "OrderStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "version" INTEGER NOT NULL DEFAULT 0,
    "snapshotSealed" BOOLEAN NOT NULL DEFAULT false,
    "currency" CHAR(3) NOT NULL,
    "subtotalMinor" INTEGER NOT NULL,
    "shippingMinor" INTEGER NOT NULL DEFAULT 0,
    "taxMinor" INTEGER NOT NULL DEFAULT 0,
    "totalMinor" INTEGER NOT NULL,
    "pricingPolicyVersion" VARCHAR(64) NOT NULL,
    "contactEmail" VARCHAR(254) NOT NULL,
    "contactPhone" VARCHAR(16) NOT NULL,
    "shippingSnapshot" JSONB NOT NULL,
    "addressId" UUID,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "cancelledAt" TIMESTAMPTZ(3),
    "fulfilledAt" TIMESTAMPTZ(3),
    "paymentReference" VARCHAR(200),
    "paymentVerifiedAt" TIMESTAMPTZ(3),
    "inventoryCommittedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderItem" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "orderId" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "productName" VARCHAR(200) NOT NULL,
    "productSlug" VARCHAR(240) NOT NULL,
    "variantName" VARCHAR(150) NOT NULL,
    "sku" VARCHAR(100) NOT NULL,
    "imageUrl" TEXT NOT NULL,
    "imageAlt" VARCHAR(300) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceMinor" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "lineTotalMinor" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Address_userId_createdAt_idx" ON "Address"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Order_activeCheckoutKey_key" ON "Order"("activeCheckoutKey");

-- CreateIndex
CREATE UNIQUE INDEX "Order_paymentReference_key" ON "Order"("paymentReference");

-- CreateIndex
CREATE INDEX "Order_userId_createdAt_id_idx" ON "Order"("userId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Order_status_expiresAt_idx" ON "Order"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "Order_addressId_idx" ON "Order"("addressId");

-- CreateIndex
CREATE UNIQUE INDEX "Order_userId_idempotencyKey_key" ON "Order"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "OrderItem_variantId_idx" ON "OrderItem"("variantId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderItem_orderId_variantId_key" ON "OrderItem"("orderId", "variantId");

-- AddForeignKey
ALTER TABLE "Address" ADD CONSTRAINT "Address_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_addressId_fkey" FOREIGN KEY ("addressId") REFERENCES "Address"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Address" ADD CONSTRAINT "Address_country_shape" CHECK ("country" ~ '^[A-Z]{2}$');
ALTER TABLE "Order" ADD CONSTRAINT "Order_amounts" CHECK (
  "subtotalMinor" >= 0 AND "shippingMinor" >= 0 AND "taxMinor" >= 0 AND "totalMinor" >= 0 AND
  "totalMinor"::bigint = "subtotalMinor"::bigint + "shippingMinor"::bigint + "taxMinor"::bigint AND
  "currency" ~ '^[A-Z]{3}$' AND "version" >= 0 AND "expiresAt" > "createdAt"
);
ALTER TABLE "Order" ADD CONSTRAINT "Order_contact_snapshot" CHECK (
  "contactEmail" = lower(btrim("contactEmail")) AND position('@' in "contactEmail") > 1 AND
  "contactPhone" ~ '^\+[1-9][0-9]{7,14}$' AND jsonb_typeof("shippingSnapshot") = 'object' AND
  "requestHash" ~ '^[a-f0-9]{64}$' AND "quoteHash" ~ '^[a-f0-9]{64}$'
);
ALTER TABLE "Order" ADD CONSTRAINT "Order_status_evidence" CHECK (
  ("status" = 'PENDING_PAYMENT' AND "activeCheckoutKey" IS NOT NULL AND "paymentReference" IS NULL AND "paymentVerifiedAt" IS NULL AND "inventoryCommittedAt" IS NULL AND "cancelledAt" IS NULL AND "fulfilledAt" IS NULL) OR
  ("status" = 'CANCELLED' AND "activeCheckoutKey" IS NULL AND "paymentReference" IS NULL AND "paymentVerifiedAt" IS NULL AND "inventoryCommittedAt" IS NULL AND "cancelledAt" IS NOT NULL AND "fulfilledAt" IS NULL) OR
  ("status" = 'PAID' AND "activeCheckoutKey" IS NULL AND "paymentReference" IS NOT NULL AND "paymentVerifiedAt" IS NOT NULL AND "inventoryCommittedAt" IS NOT NULL AND "cancelledAt" IS NULL AND "fulfilledAt" IS NULL) OR
  ("status" = 'FULFILLED' AND "activeCheckoutKey" IS NULL AND "paymentReference" IS NOT NULL AND "paymentVerifiedAt" IS NOT NULL AND "inventoryCommittedAt" IS NOT NULL AND "cancelledAt" IS NULL AND "fulfilledAt" IS NOT NULL)
);
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_amounts" CHECK (
  "quantity" BETWEEN 1 AND 99 AND "unitPriceMinor" >= 0 AND "lineTotalMinor" >= 0 AND
  "lineTotalMinor"::bigint = "quantity"::bigint * "unitPriceMinor"::bigint AND "currency" ~ '^[A-Z]{3}$'
);

-- Only construction inside the creating transaction may insert order items.
-- Order snapshots are immutable once sealed; catalog changes cannot rewrite them.
CREATE FUNCTION commercehub_order_item_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Order item snapshots are immutable' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Order" WHERE "id" = NEW."orderId" AND "snapshotSealed" = false AND "status" = 'PENDING_PAYMENT') THEN
    RAISE EXCEPTION 'Order snapshot is sealed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "OrderItem_immutable" BEFORE INSERT OR UPDATE OR DELETE ON "OrderItem" FOR EACH ROW EXECUTE FUNCTION commercehub_order_item_guard();

CREATE FUNCTION commercehub_order_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Order retention requires a reviewed retention process' USING ERRCODE = '23514';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'PENDING_PAYMENT' OR NEW."version" <> 0 OR NEW."snapshotSealed" <> false THEN
      RAISE EXCEPTION 'Orders must start as unsealed pending snapshots' USING ERRCODE = '23514';
    END IF;
    IF NEW."addressId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Address" WHERE "id" = NEW."addressId" AND "userId" = NEW."userId") THEN
      RAISE EXCEPTION 'Shipping address ownership mismatch' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF ROW(NEW."id", NEW."userId", NEW."idempotencyKey", NEW."requestHash", NEW."quoteHash", NEW."currency", NEW."subtotalMinor", NEW."shippingMinor", NEW."taxMinor", NEW."totalMinor", NEW."pricingPolicyVersion", NEW."contactEmail", NEW."contactPhone", NEW."shippingSnapshot", NEW."expiresAt", NEW."createdAt")
     IS DISTINCT FROM
     ROW(OLD."id", OLD."userId", OLD."idempotencyKey", OLD."requestHash", OLD."quoteHash", OLD."currency", OLD."subtotalMinor", OLD."shippingMinor", OLD."taxMinor", OLD."totalMinor", OLD."pricingPolicyVersion", OLD."contactEmail", OLD."contactPhone", OLD."shippingSnapshot", OLD."expiresAt", OLD."createdAt") THEN
    RAISE EXCEPTION 'Order snapshots and ownership are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW."snapshotSealed" <> true OR (NEW."addressId" IS DISTINCT FROM OLD."addressId" AND NEW."addressId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Order snapshot cannot be reopened or retargeted' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" = OLD."status" THEN
    IF NEW."version" <> OLD."version" OR NEW."activeCheckoutKey" IS DISTINCT FROM OLD."activeCheckoutKey" OR
       ROW(NEW."paymentReference", NEW."paymentVerifiedAt", NEW."inventoryCommittedAt", NEW."cancelledAt", NEW."fulfilledAt") IS DISTINCT FROM ROW(OLD."paymentReference", OLD."paymentVerifiedAt", OLD."inventoryCommittedAt", OLD."cancelledAt", OLD."fulfilledAt") OR
       NOT ((OLD."snapshotSealed" = false AND NEW."snapshotSealed" = true) OR (OLD."addressId" IS NOT NULL AND NEW."addressId" IS NULL)) THEN
      RAISE EXCEPTION 'Unsupported order update' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF OLD."snapshotSealed" <> true OR NEW."version" <> OLD."version" + 1 THEN
      RAISE EXCEPTION 'Order transition requires a sealed snapshot and version increment' USING ERRCODE = '23514';
    END IF;
    IF OLD."status" = 'PENDING_PAYMENT' AND NEW."status" = 'CANCELLED' THEN
      NULL;
    ELSIF OLD."status" = 'PENDING_PAYMENT' AND NEW."status" = 'PAID' THEN
      -- Metadata alone is not proof of payment. A future trusted payment adapter
      -- must verify provider evidence, deduct stock and update this row atomically.
      IF NEW."paymentVerifiedAt" >= OLD."expiresAt" OR clock_timestamp() >= OLD."expiresAt" THEN
        RAISE EXCEPTION 'Expired order cannot accept payment' USING ERRCODE = '23514';
      END IF;
    ELSIF OLD."status" = 'PAID' AND NEW."status" = 'FULFILLED' THEN
      IF ROW(NEW."paymentReference", NEW."paymentVerifiedAt", NEW."inventoryCommittedAt") IS DISTINCT FROM ROW(OLD."paymentReference", OLD."paymentVerifiedAt", OLD."inventoryCommittedAt") THEN
        RAISE EXCEPTION 'Verified payment evidence is immutable' USING ERRCODE = '23514';
      END IF;
    ELSE
      RAISE EXCEPTION 'Unsupported order transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Order_guard" BEFORE INSERT OR UPDATE OR DELETE ON "Order" FOR EACH ROW EXECUTE FUNCTION commercehub_order_guard();

-- Deferred until commit: creation inserts items, then seals the parent. An
-- incomplete, empty or inconsistent snapshot can never become a committed order.
CREATE FUNCTION commercehub_order_complete() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE current_order "Order"%ROWTYPE; item_count bigint; item_sum numeric; currencies_match boolean;
BEGIN
  SELECT * INTO current_order FROM "Order" WHERE "id" = NEW."id";
  SELECT count(*), coalesce(sum("lineTotalMinor"::bigint), 0), bool_and("currency" = current_order."currency")
    INTO item_count, item_sum, currencies_match FROM "OrderItem" WHERE "orderId" = NEW."id";
  IF current_order."snapshotSealed" <> true OR item_count < 1 OR item_count > 100 OR item_sum <> current_order."subtotalMinor" OR currencies_match IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Incomplete or inconsistent order snapshot' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "Order_snapshot_complete" AFTER INSERT OR UPDATE ON "Order" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION commercehub_order_complete();

COMMIT;
