import type { GuardConnection } from "@/lib/production-database";
import { verifyMigratedSchema } from "../../../scripts/checkout-test-schema.mjs";

export const DEMO_GRANTS: Record<string, readonly string[]> = {
  Category: ["SELECT", "INSERT"], Product: ["SELECT", "INSERT"], ProductImage: ["SELECT", "INSERT"], ProductVariant: ["SELECT", "INSERT"],
  Inventory: ["SELECT", "INSERT", "UPDATE"], User: ["SELECT", "INSERT"], Session: ["SELECT", "INSERT", "DELETE"],
  Account: [], Verification: [], AuthThrottle: ["SELECT", "INSERT", "UPDATE", "DELETE"],
  Cart: ["SELECT", "INSERT", "UPDATE"], CartItem: ["SELECT", "INSERT", "UPDATE", "DELETE"], CartMerge: [], Address: ["SELECT"],
  Order: ["SELECT", "INSERT", "UPDATE"], OrderItem: ["SELECT", "INSERT"], PaymentAttempt: ["SELECT", "INSERT", "UPDATE"],
  _prisma_migrations: ["SELECT"],
};
export async function verifyDemoGrants(client: Pick<GuardConnection, "query">) {
  const rows = (await client.query(`SELECT t.name,p.privilege,
    has_table_privilege(current_user,format('public.%I',t.name),p.privilege) AS allowed,
    CASE WHEN p.privilege IN ('SELECT','INSERT','UPDATE','REFERENCES') THEN has_any_column_privilege(current_user,format('public.%I',t.name),p.privilege)
    ELSE has_table_privilege(current_user,format('public.%I',t.name),p.privilege) END AS column_allowed
    FROM unnest($1::text[]) AS t(name) CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p(privilege)`, [Object.keys(DEMO_GRANTS)])).rows;
  if (rows.length !== Object.keys(DEMO_GRANTS).length * 7 || rows.some(r => {
    const expected = DEMO_GRANTS[String(r.name)]?.includes(String(r.privilege));
    return expected === undefined || r.allowed !== expected || r.column_allowed !== expected;
  })) throw new Error("Demo runtime grants rejected.");
}
export async function verifyDemoSchema(client: Pick<GuardConnection, "query">, reviewed: {name:string;sql:string}[], runtime = true) {
  const history = (await client.query("SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present")).rows[0];
  if (history?.present !== true) throw new Error("Authentic Prisma migration history required for demo.");
  await verifyMigratedSchema(client, reviewed, (_label: string, passed: boolean) => {
    if (!passed) throw new Error("Demo migration history or schema rejected.");
  }, { fixturePrivileges: false });
  if (runtime) await verifyDemoGrants(client);
}
export function demoGrantsPlan() {
  return [
    '-- REVIEW ONLY. Execute through the guarded demo-infra grants command after authorization.',
    'REVOKE ALL ON SCHEMA public FROM PUBLIC;',
    'REVOKE CREATE ON DATABASE commercehub_demo FROM PUBLIC;',
    'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, commercehub_demo_runtime;',
    'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, commercehub_demo_runtime;',
    'GRANT USAGE ON SCHEMA public TO commercehub_demo_runtime;',
    ...Object.entries(DEMO_GRANTS).filter(([,p])=>p.length).map(([t,p])=>`GRANT ${p.join(', ')} ON TABLE public."${t}" TO commercehub_demo_runtime;`),
    // No future table grants: schema changes require another explicit review.
  ].join('\n')+'\n';
}
