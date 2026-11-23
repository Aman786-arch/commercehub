-- REVIEW / APPLY ONLY to the existing production storefront, never commercehub_demo.
-- Separate extension: do not add to the five shared/demo Prisma migrations.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'commercehub_production' OR current_user <> 'commercehub_schema_owner' THEN
    RAISE EXCEPTION 'ADMIN_SCHEMA_TARGET_REJECTED';
  END IF;
END $$;
CREATE TABLE public."AdminMembership" (
  "userId" uuid PRIMARY KEY REFERENCES public."User"(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('OWNER','CATALOG','OPERATIONS','SUPPORT')),
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE public."AdminAudit" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "actorId" uuid NOT NULL REFERENCES public."User"(id) ON DELETE RESTRICT,
  "operationId" uuid NOT NULL,
  action text NOT NULL,
  "resourceId" uuid NOT NULL,
  "requestHash" varchar(64) NOT NULL,
  before jsonb NOT NULL,
  after jsonb NOT NULL,
  result jsonb NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("actorId", "operationId")
);
CREATE INDEX "AdminAudit_createdAt_id_idx" ON public."AdminAudit" ("createdAt" DESC, id);
CREATE INDEX "AdminAudit_resourceId_idx" ON public."AdminAudit" ("resourceId", "createdAt");
CREATE FUNCTION public.commercehub_admin_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'ADMIN_AUDIT_IMMUTABLE'; END $$;
CREATE TRIGGER "AdminAudit_immutable" BEFORE UPDATE OR DELETE ON public."AdminAudit"
  FOR EACH ROW EXECUTE FUNCTION public.commercehub_admin_audit_immutable();
REVOKE ALL ON public."AdminMembership", public."AdminAudit" FROM PUBLIC;
GRANT SELECT ON public."AdminMembership" TO commercehub_app_runtime;
GRANT SELECT, INSERT ON public."AdminAudit" TO commercehub_app_runtime;
-- Do not grant staff membership writes or audit UPDATE/DELETE/TRUNCATE to runtime.
-- Existing catalog mutation permissions must be reviewed separately before enablement.
COMMIT;
