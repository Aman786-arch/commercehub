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
END $$;
GRANT INSERT ON public."Order", public."OrderItem" TO commercehub_app_runtime;
GRANT INSERT, UPDATE ON public."PaymentAttempt" TO commercehub_app_runtime;
GRANT UPDATE (quantity, "updatedAt") ON public."Inventory" TO commercehub_app_runtime;
-- Existing guarded Order UPDATE, cart/auth/address permissions remain unchanged.
-- No staff/OWNER/audit permissions, DELETE/TRUNCATE, ownership or schema grants.
COMMIT;
