import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// Parse object names only from fingerprint-verified SQL; never execute it here.
export function schemaManifest(reviewed) {
  const sql = reviewed.map(m => m.sql).join("\n");
  const names = regex => [...sql.matchAll(regex)].map(m => m[1]);
  const tables = [...sql.matchAll(/CREATE TABLE "([^"]+)" \(([\s\S]*?)\r?\n\);/g)].map(m => ({
    name: m[1], columns: [...m[2].matchAll(/^\s*"([^"]+)" /gm)].map(c => c[1]),
  }));
  assert.equal(tables.length, 17);
  const constraintTables = {};
  for (const table of sql.matchAll(/CREATE TABLE "([^"]+)" \(([\s\S]*?)\r?\n\);/g)) {
    for (const constraint of table[2].matchAll(/CONSTRAINT "([^"]+)"/g)) constraintTables[constraint[1]] = table[1];
  }
  for (const m of sql.matchAll(/ALTER TABLE "([^"]+)"\s+ADD CONSTRAINT "([^"]+)"/g)) constraintTables[m[2]] = m[1];
  return { tables,
    indexes: names(/CREATE (?:UNIQUE )?INDEX "([^"]+)"/g),
    constraints: names(/(?:ADD )?CONSTRAINT "([^"]+)"/g),
    functions: names(/CREATE FUNCTION ([a-z_]+)\(\)/g),
    triggers: names(/CREATE (?:CONSTRAINT )?TRIGGER "([^"]+)"/g),
    constraintTables,
    indexDetails: [...sql.matchAll(/CREATE (UNIQUE )?INDEX "([^"]+)"\s+ON "([^"]+)"\(([^;]+)\);/g)].map(m => ({ name: m[2], table: m[3], unique: Boolean(m[1]), columns: [...m[4].matchAll(/"([^"]+)"/g)].map(c => c[1]) })),
    functionDetails: [...sql.matchAll(/CREATE FUNCTION ([a-z_]+)\(\) RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS \$\$([\s\S]*?)\$\$;/g)].map(m => ({ name: m[1], body: m[2].trim().replace(/\r\n/g, "\n") })),
    triggerDetails: [...sql.matchAll(/CREATE (CONSTRAINT )?TRIGGER "([^"]+)" [^;]+? ON "([^"]+)" [^;]+?EXECUTE FUNCTION ([a-z_]+)\(\);/g)].map(m => ({ name: m[2], table: m[3], function: m[4], deferred: Boolean(m[1]) })),
    enums: [...sql.matchAll(/CREATE TYPE "([^"]+)" AS ENUM \(([\s\S]*?)\);/g)].map(m => ({ name: m[1], labels: [...m[2].matchAll(/'([^']+)'/g)].map(v => v[1]) })),
  };
}

export async function verifyMigratedSchema(client, reviewed, check, options = {}) {
  // The original isolated bootstrap executes reviewed migration.sql files directly
  // using pg, not Prisma Migrate. Therefore _prisma_migrations is normally absent.
  // When it *is* present, it must match exactly. In both cases, every expected
  // table/column/index/constraint/function/trigger/enum is verified below.
  const hasHistory = (await client.query("SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present")).rows[0].present === true;
  if (hasHistory) {
    const history = (await client.query('SELECT migration_name, checksum, finished_at, rolled_back_at, applied_steps_count FROM public._prisma_migrations ORDER BY migration_name')).rows;
    check("exactly five completed migration records with reviewed checksums", history.length === reviewed.length && reviewed.every((m, i) => {
      const row = history[i];
      return row.migration_name === m.name && row.checksum === createHash("sha256").update(m.sql).digest("hex") && row.finished_at != null && row.rolled_back_at == null && row.applied_steps_count === 1;
    }));
  } else {
    check("direct-SQL bootstrap has no Prisma migration history", true);
  }
  const manifest = schemaManifest(reviewed);
  const relations = (await client.query(`SELECT c.relname AS name, c.relkind AS kind,
    (NOT c.relrowsecurity AND NOT c.relforcerowsecurity) AS no_rls,
    CASE WHEN c.relkind='i' THEN (SELECT indisvalid AND indisready FROM pg_index WHERE indexrelid=c.oid) ELSE true END AS valid
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'`)).rows;
  for (const table of manifest.tables) {
    check(`table ${table.name}`, relations.some(r => r.name === table.name && r.kind === "r" && r.no_rls));
    const columns = (await client.query(`SELECT attname FROM pg_attribute WHERE attrelid=to_regclass($1) AND attnum>0 AND NOT attisdropped`, [`public."${table.name}"`])).rows.map(r => r.attname);
    check(`columns ${table.name}`, table.columns.every(c => columns.includes(c)));
    if (options.fixturePrivileges !== false) check(`fixture DML privileges ${table.name}`, (await client.query("SELECT bool_and(has_table_privilege(current_user,$1,privilege)) AS allowed FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) AS privilege", [`public."${table.name}"`])).rows[0].allowed === true);
  }
  const indexes = (await client.query(`SELECT i.relname AS name, c.relname AS table_name, x.indisunique AS unique,
    ARRAY(SELECT a.attname::text FROM unnest(x.indkey) WITH ORDINALITY AS k(num,ord)
      JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=k.num ORDER BY k.ord) AS columns
    FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_class c ON c.oid=x.indrelid
    WHERE i.relnamespace='public'::regnamespace AND x.indisvalid AND x.indisready AND x.indpred IS NULL AND x.indexprs IS NULL`)).rows;
  check("complete index manifest", manifest.indexDetails.length === manifest.indexes.length);
  for (const expected of manifest.indexDetails) check(`index ${expected.name}`, relations.some(r => r.name === expected.name && r.kind === "i" && r.valid) && indexes.some(i => i.name === expected.name && i.table_name === expected.table && i.unique === expected.unique && JSON.stringify(i.columns) === JSON.stringify(expected.columns)));
  const constraints = (await client.query("SELECT conname, conrelid::regclass::text AS relation FROM pg_constraint WHERE connamespace='public'::regnamespace AND convalidated")).rows;
  for (const name of manifest.constraints) check(`constraint ${name}`, constraints.some(c => c.conname === name && c.relation === `"${manifest.constraintTables[name]}"`));
  const functions = (await client.query("SELECT proname, prosrc, prosecdef, proconfig, prorettype::regtype::text AS returns FROM pg_proc WHERE pronamespace='public'::regnamespace AND pronargs=0")).rows;
  check("complete function manifest", manifest.functionDetails.length === manifest.functions.length);
  for (const expected of manifest.functionDetails) check(`function ${expected.name}`, functions.some(f => f.proname === expected.name && f.prosrc.trim().replace(/\r\n/g, "\n") === expected.body && !f.prosecdef && f.returns === "trigger" && JSON.stringify(f.proconfig) === JSON.stringify(["search_path=public, pg_temp"])));
  const triggers = (await client.query(`SELECT tgname, c.relname AS table_name, p.proname AS function_name, t.tgenabled, t.tgdeferrable, t.tginitdeferred
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE c.relnamespace='public'::regnamespace AND NOT t.tgisinternal`)).rows;
  check("complete trigger manifest", manifest.triggerDetails.length === manifest.triggers.length);
  for (const expected of manifest.triggerDetails) check(`enabled trigger ${expected.name}`, triggers.some(t => t.tgname === expected.name && t.table_name === expected.table && t.function_name === expected.function && t.tgenabled === "O" && t.tgdeferrable === expected.deferred && t.tginitdeferred === expected.deferred));
  check("no unexpected triggers on fixture tables", triggers.filter(t => manifest.tables.some(table => table.name === t.table_name)).length === manifest.triggers.length);
  // Cleanup must have no incoming cascades or rewrite rules beyond the reviewed
  // schema. Its only DELETE target is explicitly recorded CartItem primary keys.
  const cleanup = (await client.query(`SELECT NOT EXISTS(SELECT 1 FROM pg_constraint WHERE contype='f' AND confrelid='public."CartItem"'::regclass) AND NOT EXISTS(SELECT 1 FROM pg_rewrite WHERE ev_class='public."CartItem"'::regclass) AS safe`)).rows[0];
  check("CartItem cleanup has no incoming foreign keys or rewrite rules", cleanup.safe === true);
  const enums = (await client.query(`SELECT t.typname AS name, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid WHERE t.typnamespace='public'::regnamespace GROUP BY t.typname`)).rows;
  for (const expected of manifest.enums) check(`enum ${expected.name}`, enums.some(e => e.name === expected.name && JSON.stringify(e.labels) === JSON.stringify(expected.labels)));
}
