-- REVIEW ONLY. Not part of the shared migration chain. NOT applied by builds.
-- A separate authorized schema operator must verify the existing five migrations,
-- runtime identity and this exact diff before applying. No data changes or DDL.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
DO $$ BEGIN
  IF current_database() <> 'commercehub_production' OR current_user <> 'commercehub_schema_owner'
     OR session_user <> 'commercehub_schema_owner' OR current_schema() <> 'public' THEN
    RAISE EXCEPTION 'PAYMENT_PERMISSION_TARGET_REJECTED';
  END IF;
  IF to_regclass('public."PaymentAttempt"') IS NULL OR to_regclass('public."OrderItem"') IS NULL
     OR to_regclass('public."Inventory"') IS NULL THEN
    RAISE EXCEPTION 'PAYMENT_SCHEMA_REQUIRED';
  END IF;
  IF has_any_column_privilege('commercehub_app_runtime','public."Order"','INSERT')
     OR has_any_column_privilege('commercehub_app_runtime','public."OrderItem"','INSERT')
     OR has_any_column_privilege('commercehub_app_runtime','public."PaymentAttempt"','INSERT')
     OR has_any_column_privilege('commercehub_app_runtime','public."PaymentAttempt"','UPDATE') THEN
    RAISE EXCEPTION 'PAYMENT_GRANT_BASELINE_CHANGED';
  END IF;
  IF NOT has_column_privilege('commercehub_app_runtime','public."Inventory"','quantity','UPDATE')
     OR NOT has_column_privilege('commercehub_app_runtime','public."Inventory"','updatedAt','UPDATE') THEN
    RAISE EXCEPTION 'EXISTING_INVENTORY_GRANTS_REQUIRED';
  END IF;
END $$;
GRANT INSERT (id,"userId","idempotencyKey","requestHash","quoteHash","activeCheckoutKey",status,currency,"subtotalMinor","shippingMinor","taxMinor","totalMinor","pricingPolicyVersion","contactEmail","contactPhone","shippingSnapshot","addressId","expiresAt","createdAt","updatedAt") ON public."Order" TO commercehub_app_runtime;
GRANT INSERT (id,"orderId","variantId","productId","productName","productSlug","variantName",sku,"imageUrl","imageAlt",quantity,"unitPriceMinor",currency,"lineTotalMinor","createdAt") ON public."OrderItem" TO commercehub_app_runtime;
GRANT INSERT (id,"orderId","amountMinor",currency,status,"createdAt","updatedAt") ON public."PaymentAttempt" TO commercehub_app_runtime;
GRANT UPDATE ("gatewayOrderId","gatewayPaymentId",status,"verifiedAt","updatedAt") ON public."PaymentAttempt" TO commercehub_app_runtime;
-- No new Inventory grant: quantity/updatedAt UPDATE already exists for admin stock.
-- No PaymentAttempt identity/ownership/amount/currency UPDATE permission.
-- Existing guarded Order UPDATE, cart/auth/address permissions remain unchanged.
-- No staff/OWNER/audit permissions, DELETE/TRUNCATE, ownership or schema grants.
COMMIT;
