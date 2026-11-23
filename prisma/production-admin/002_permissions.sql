-- Separate reviewed storefront-only permission extension; never execute on demo.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'commercehub_production' OR current_user <> 'commercehub_schema_owner'
    OR to_regclass('public."AdminAudit"') IS NULL THEN RAISE EXCEPTION 'ADMIN_GRANT_TARGET_REJECTED'; END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON public."Category", public."Product", public."ProductVariant" TO commercehub_app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public."ProductImage" TO commercehub_app_runtime;
GRANT SELECT, INSERT ON public."Inventory" TO commercehub_app_runtime;
GRANT UPDATE (quantity, "updatedAt") ON public."Inventory" TO commercehub_app_runtime;
GRANT UPDATE (status, version, "fulfilledAt", "updatedAt") ON public."Order" TO commercehub_app_runtime;
-- No new grants on PaymentAttempt, OrderItem, User, auth tables, or membership writes.
-- No catalog/inventory DELETE, no schema/owner grants, no production payment enablement.
COMMIT;
