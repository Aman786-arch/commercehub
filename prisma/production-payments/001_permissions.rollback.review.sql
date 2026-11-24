-- REVIEW ONLY. Do not run while an order/payment could be in flight.
-- Valid only if the matching apply plan passed its zero-new-privilege baseline.
BEGIN;
SET LOCAL search_path = public, pg_catalog;
DO $$ BEGIN
  IF current_database() <> 'commercehub_production' OR current_user <> 'commercehub_schema_owner'
     OR session_user <> 'commercehub_schema_owner' OR current_schema() <> 'public' THEN
    RAISE EXCEPTION 'PAYMENT_PERMISSION_TARGET_REJECTED';
  END IF;
  IF EXISTS(SELECT 1 FROM public."Order" WHERE "pricingPolicyVersion" LIKE 'owner-live-test-v1:%') THEN
    RAISE EXCEPTION 'CONTROLLED_ORDER_EXISTS_RECONCILE_BEFORE_REVOKING';
  END IF;
END $$;
REVOKE INSERT (id,"userId","idempotencyKey","requestHash","quoteHash","activeCheckoutKey",status,currency,"subtotalMinor","shippingMinor","taxMinor","totalMinor","pricingPolicyVersion","contactEmail","contactPhone","shippingSnapshot","addressId","expiresAt","createdAt","updatedAt") ON public."Order" FROM commercehub_app_runtime RESTRICT;
REVOKE INSERT (id,"orderId","variantId","productId","productName","productSlug","variantName",sku,"imageUrl","imageAlt",quantity,"unitPriceMinor",currency,"lineTotalMinor","createdAt") ON public."OrderItem" FROM commercehub_app_runtime RESTRICT;
REVOKE INSERT (id,"orderId","amountMinor",currency,status,"createdAt","updatedAt") ON public."PaymentAttempt" FROM commercehub_app_runtime RESTRICT;
REVOKE UPDATE ("gatewayOrderId","gatewayPaymentId",status,"verifiedAt","updatedAt") ON public."PaymentAttempt" FROM commercehub_app_runtime RESTRICT;
-- Preserve all pre-existing SELECT, Order UPDATE, Inventory, admin/auth grants.
COMMIT;
