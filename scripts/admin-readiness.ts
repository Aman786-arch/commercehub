// Read-only production storefront admin preflight. Never bootstraps staff or applies SQL.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { assertAdminRuntime } from "../src/lib/admin/policy";
import { getPrisma } from "../src/lib/prisma";
import { id } from "../src/lib/admin/policy";
async function main() {
  const mode = process.argv[2] ?? "--plan";
  if (!["--plan", "--check-config", "--check-schema", "--find-owner"].includes(mode)) throw Error("MODE_REJECTED");
  if (mode === "--plan") {
    const files = ["prisma/production-admin/001_admin.sql", "prisma/production-admin/002_permissions.sql"];
    const sql = await Promise.all(files.map(async path => ({ path, sha256: createHash("sha256").update(await readFile(path)).digest("hex") })));
    console.log(JSON.stringify({ status: "PREPARED_NOT_APPLIED", database: "commercehub_production", sql, requiresVerifiedStaffMembership: true, requiresExplicitAdminEnablement: true, demoChanges: false, mutationsPerformed: 0 })); return;
  }
  if (!process.env.DATABASE_URL) { console.log(JSON.stringify({ status: "UNCONFIGURED", physicalDatabaseVerified: false, mutationsPerformed: 0 })); process.exitCode = 2; return; }
  // Candidate lookup must work before admin enablement. This validates a copy;
  // it does not change the service flag, database roles or process environment.
  if (assertAdminRuntime(mode === "--find-owner" ? { ...process.env, COMMERCEHUB_ADMIN_ENABLED: "true" } : process.env) !== "commercehub_production") throw Error("PRODUCTION_STOREFRONT_REQUIRED");
  if (mode === "--check-config") { console.log(JSON.stringify({ status: "CONFIG_VALID_NOT_CONNECTED", mutationsPerformed: 0 })); return; }
  const db = getPrisma();
  try {
    const result = await db.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      if (mode === "--find-owner") {
        const wanted = process.argv[3] ? id(process.argv[3]) : null;
        const rows = await tx.$queryRaw<{ id: string; email: string; createdAt: Date }[]>`SELECT id,email,"createdAt" FROM public."User" WHERE "emailVerified"=true AND (${wanted}::uuid IS NULL OR id=${wanted}::uuid) ORDER BY "createdAt" DESC,id LIMIT 21`;
        const mask = (email: string) => { const [name, domain = ""] = email.split("@"); return name.slice(0, 2) + "***@" + domain.slice(0, 1) + "***"; };
        return { status: "SELECTION_REQUIRED", physicalDatabaseVerified: true, candidates: rows.slice(0, 20).map(r => ({ id: r.id, maskedEmail: mask(r.email), emailVerified: true, createdAt: r.createdAt.toISOString() })), moreCandidatesExist: rows.length > 20, ownerAssigned: false, mutationsPerformed: 0 };
      }
      const [tables] = await tx.$queryRaw<{ memberships: boolean; audit: boolean }[]>`SELECT to_regclass('public."AdminMembership"') IS NOT NULL AS memberships, to_regclass('public."AdminAudit"') IS NOT NULL AS audit`;
      if (!tables?.memberships || !tables.audit) throw Error("ADMIN_SCHEMA_MISSING");
      const [safety] = await tx.$queryRaw<{ immutable: boolean; membershipReadOnly: boolean; auditAppendOnly: boolean }[]>`SELECT
        EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public."AdminAudit"'::regclass AND tgname='AdminAudit_immutable' AND tgenabled IN ('O','A')) AS immutable,
        has_table_privilege(current_user,'public."AdminMembership"','SELECT') AND NOT (has_any_column_privilege(current_user,'public."AdminMembership"','INSERT') OR has_any_column_privilege(current_user,'public."AdminMembership"','UPDATE') OR has_table_privilege(current_user,'public."AdminMembership"','DELETE') OR has_table_privilege(current_user,'public."AdminMembership"','TRUNCATE')) AS "membershipReadOnly",
        has_table_privilege(current_user,'public."AdminAudit"','SELECT') AND has_table_privilege(current_user,'public."AdminAudit"','INSERT') AND NOT (has_any_column_privilege(current_user,'public."AdminAudit"','UPDATE') OR has_table_privilege(current_user,'public."AdminAudit"','DELETE') OR has_table_privilege(current_user,'public."AdminAudit"','TRUNCATE')) AS "auditAppendOnly"`;
      if (!safety?.immutable || !safety.membershipReadOnly || !safety.auditAppendOnly) throw Error("ADMIN_AUDIT_PERMISSIONS_REJECTED");
      const permissions = await tx.$queryRaw<{ allowed: boolean }[]>`SELECT has_table_privilege(current_user, t.name, 'INSERT') AND has_table_privilege(current_user,t.name,'UPDATE') AS allowed FROM unnest(ARRAY['public."Product"','public."Category"','public."ProductVariant"','public."ProductImage"']) t(name)`;
      if (permissions.length !== 4 || permissions.some(p => !p.allowed)) throw Error("CATALOG_PERMISSIONS_MISSING");
      const [columns] = await tx.$queryRaw<{ stock: boolean; fulfill: boolean; images: boolean }[]>`SELECT has_column_privilege(current_user,'public."Inventory"','quantity','UPDATE') AS stock, has_column_privilege(current_user,'public."Order"','fulfilledAt','UPDATE') AS fulfill, has_table_privilege(current_user,'public."ProductImage"','DELETE') AS images`;
      if (!columns?.stock || !columns.fulfill || !columns.images) throw Error("ADMIN_MUTATION_PERMISSIONS_MISSING");
      const [staff] = await tx.$queryRaw<{ present: boolean }[]>`SELECT EXISTS(SELECT 1 FROM public."AdminMembership" m JOIN public."User" u ON u.id=m."userId" WHERE m.role='OWNER' AND u."emailVerified"=true) AS present`;
      return { status: staff.present ? "PASS" : "NO_VERIFIED_OWNER", physicalDatabaseVerified: true, auditAppendOnly: true, membershipReadOnly: true, mutationsPerformed: 0 };
    }, { isolationLevel: "RepeatableRead", timeout: 15000 });
    console.log(JSON.stringify(result)); if (result.status !== "PASS") process.exitCode = 1;
  } finally { await db.$disconnect(); }
}
main().catch(() => { console.error(JSON.stringify({ status: "BLOCKED", details: "SUPPRESSED", mutationsPerformed: 0 })); process.exitCode = 1; });
