import assert from "node:assert/strict";
import test from "node:test";
import { TLSSocket } from "node:tls";
import { Socket } from "node:net";
import { productionTarget, assertPortfolioEnvironment, assertVercelEnvironment, TEST_ENDPOINT, CATALOG_APPROVAL, prismaDatasource } from "./deployment-policy";
import { verifyProductionConnection, type GuardConnection } from "./production-database";
import { seedProducts } from "../../prisma/catalog";
import { approvedPortfolioPrice, portfolioPrices } from "./portfolio-catalog";
import { productionCatalogPlan, runtimeGrantsPlan } from "../../scripts/production-plan";
import { mapCatalog, type CatalogRows } from "./catalog-mapper";
import { availableStock, mapCart, type CartVariant } from "./cart/mapper";
import { priceCheckout } from "./orders/pricing";

const host = "ep-reviewed-production.c-3.ap-southeast-1.aws.neon.tech";
const runtimeUrl = `postgresql://commercehub_app_runtime:synthetic@${host}/commercehub_production?sslmode=verify-full`;
const base: NodeJS.ProcessEnv = { NODE_ENV: "production", DATABASE_URL: runtimeUrl, COMMERCEHUB_PRODUCTION_DATABASE_HOST: host,
  COMMERCEHUB_PAYMENTS_ENABLED: "false", NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "false", COMMERCEHUB_CATALOG_APPROVAL: CATALOG_APPROVAL };

test("explicit production configuration accepts only separate pinned runtime identity", () => {
  assert.equal(assertPortfolioEnvironment(base).database, "commercehub_production");
  assertVercelEnvironment({ ...base, VERCEL: "1", VERCEL_ENV: "production" });
  assert.throws(() => assertVercelEnvironment({ ...base, VERCEL_ENV: "preview" }));
  const schemaEnv = { ...base, COMMERCEHUB_SCHEMA_DATABASE_URL: runtimeUrl.replace("commercehub_app_runtime", "commercehub_schema_owner") };
  assert.equal(productionTarget(schemaEnv, "schema").role, "commercehub_schema_owner");
  assert.throws(() => assertPortfolioEnvironment(schemaEnv));
});

test("production Prisma exposes no datasource for offline commands and refuses destructive or implicit migration paths", () => {
  for (const command of ["generate", "validate", "format"]) assert.equal(prismaDatasource(base, [command]), undefined);
  for (const args of [["db", "push"], ["migrate", "reset"], ["migrate", "dev"], ["migrate", "resolve", "--applied", "anything"], ["migrate", "deploy"]]) {
    assert.throws(() => prismaDatasource(base, args));
  }
  const prepared = { ...base, COMMERCEHUB_SCHEMA_PREPARATION: "empty-production-v1", COMMERCEHUB_SCHEMA_DATABASE_URL: runtimeUrl.replace("commercehub_app_runtime", "commercehub_schema_owner") };
  assert.equal(prismaDatasource(prepared, ["migrate", "deploy"]), prepared.COMMERCEHUB_SCHEMA_DATABASE_URL);
  const withoutNodeEnv = { ...prepared };
  Reflect.deleteProperty(withoutNodeEnv, "NODE_ENV");
  assert.equal(prismaDatasource(withoutNodeEnv, ["migrate", "deploy"]), prepared.COMMERCEHUB_SCHEMA_DATABASE_URL);
  assert.throws(() => prismaDatasource({ ...prepared, VERCEL: "1" }, ["migrate", "deploy"]));
  assert.throws(() => prismaDatasource({ NODE_ENV: "development", DATABASE_URL: runtimeUrl }, ["migrate", "deploy"]));
  assert.throws(() => prismaDatasource({ NODE_ENV: "development", DATABASE_URL: runtimeUrl.replace("commercehub_production", "commercehub_test") }, ["migrate", "deploy"]));
});
for (const [label, patch] of Object.entries({
  test_database: { DATABASE_URL: runtimeUrl.replace("commercehub_production", "commercehub_test") },
  dev_database: { DATABASE_URL: runtimeUrl.replace("commercehub_production", "commercehub_dev") },
  test_role: { DATABASE_URL: runtimeUrl.replace("commercehub_app_runtime", "commercehub_sql_runner_restricted") },
  schema_role: { DATABASE_URL: runtimeUrl.replace("commercehub_app_runtime", "commercehub_schema_owner") },
  test_endpoint: { COMMERCEHUB_PRODUCTION_DATABASE_HOST: TEST_ENDPOINT, DATABASE_URL: runtimeUrl.replace(host, TEST_ENDPOINT) },
  wrong_host: { DATABASE_URL: runtimeUrl.replace(host, "ep-other.neon.tech") },
  pooler: { COMMERCEHUB_PRODUCTION_DATABASE_HOST: host.replace(".c-3.", "-pooler.c-3.") },
  unverified_tls: { DATABASE_URL: runtimeUrl.replace("verify-full", "require") },
  tls_disabled: { NODE_TLS_REJECT_UNAUTHORIZED: "0" },
  search_path: { DATABASE_URL: runtimeUrl + "&options=-csearch_path=other" },
  duplicate_ssl: { DATABASE_URL: runtimeUrl + "&sslmode=verify-full" },
  pg_override: { PGHOST: "other" }, test_config: { COMMERCEHUB_TEST_DATABASE_URL: "synthetic" },
  gateway_secret: { RAZORPAY_KEY_SECRET: "synthetic" }, public_gateway_key: { NEXT_PUBLIC_RAZORPAY_KEY_ID: "synthetic" },
  server_flag: { COMMERCEHUB_PAYMENTS_ENABLED: "true" }, public_flag: { NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "true" },
  missing_flag: { COMMERCEHUB_PAYMENTS_ENABLED: undefined }, approval: { COMMERCEHUB_CATALOG_APPROVAL: "unreviewed" },
  schema_preparation: { COMMERCEHUB_SCHEMA_PREPARATION: "empty-production-v1" },
})) test(`production rejects ${label} before connection`, () => {
  assert.throws(() => assertPortfolioEnvironment({ ...base, ...patch }));
});

function fakeClient(change: Record<string, unknown> = {}) {
  const socket = new TLSSocket(new Socket());
  Object.assign(socket, { authorized: true, servername: host });
  socket.getProtocol = () => "TLSv1.3";
  Object.defineProperty(socket, "getPeerCertificate", { value: () => ({ subjectaltname: `DNS:${host}` }) });
  const calls: string[] = [];
  const client: GuardConnection = { connection: { stream: socket }, connectionParameters: { host, ssl: {} },
    async query(sql) {
      calls.push(sql); assert(/^(SELECT|BEGIN READ ONLY|COMMIT|ROLLBACK)/.test(sql));
      let rows: Record<string, unknown>[] = [];
      if (sql.includes("AS restricted")) rows = [{ restricted: true, no_admin_membership: true, database_create: false, schema_create: false, ...change }];
      else if (sql.includes("AS owns_database")) rows = [{ owns_database: true, owns_schema: true, ...change }];
      else if (sql.includes("current_database()")) rows = [{ db: "commercehub_production", role: "commercehub_app_runtime", login: "commercehub_app_runtime", schema: "public", read_only: "on", search_path: '"$user", public', ...change }];
      else if (sql.includes("owns_relation")) rows = [{ owns_relation: false, ...change }];
      else if (sql.includes("pg_namespace") && change.extraSchema) rows = [{ nspname: "unreviewed" }];
      return { rows };
    } };
  return { client, socket, calls };
}
test("physical production connection verifies certificate, identity and restricted ownership read-only", async () => {
  const f = fakeClient();
  try { await verifyProductionConnection(f.client, base); assert.equal(f.calls.at(-1), "COMMIT"); }
  finally { f.socket.destroy(); }
});

test("schema-owner preflight excludes its own role from forbidden memberships and requires initialization privileges", async () => {
  const env = { ...base, COMMERCEHUB_SCHEMA_DATABASE_URL: runtimeUrl.replace("commercehub_app_runtime", "commercehub_schema_owner") };
  const f = fakeClient({ role: "commercehub_schema_owner", login: "commercehub_schema_owner", database_create: true, schema_create: true });
  try {
    await verifyProductionConnection(f.client, env, "schema");
    assert(f.calls.some(sql => /r\.rolname <> current_user AND pg_has_role/.test(sql)));
    assert.equal(f.calls.at(-1), "COMMIT");
  } finally { f.socket.destroy(); }
  const restricted = fakeClient({ role: "commercehub_schema_owner", login: "commercehub_schema_owner" });
  try { await assert.rejects(verifyProductionConnection(restricted.client, env, "schema")); }
  finally { restricted.socket.destroy(); }
  const nonowner = fakeClient({ role: "commercehub_schema_owner", login: "commercehub_schema_owner", database_create: true, schema_create: true, owns_database: false });
  try { await assert.rejects(verifyProductionConnection(nonowner.client, env, "schema")); }
  finally { nonowner.socket.destroy(); }
});
for (const change of [ { db: "commercehub_test" }, { role: "owner" }, { login: "owner" }, { schema: "other" }, { search_path: "other, public" },
  { read_only: "off" }, { restricted: false }, { no_admin_membership: false }, { database_create: true }, { schema_create: true }, { owns_relation: true }, { extraSchema: true } ]) {
  test(`physical connection rejects ${JSON.stringify(change)} before application use`, async () => {
    const f = fakeClient(change);
    try { await assert.rejects(verifyProductionConnection(f.client, base)); assert.equal(f.calls.at(-1), "ROLLBACK"); }
    finally { f.socket.destroy(); }
  });
}
test("physical connection rejects unauthenticated TLS before SQL", async () => {
  const f = fakeClient(); f.socket.authorized = false;
  try { await assert.rejects(verifyProductionConnection(f.client, base)); assert.deepEqual(f.calls, []); }
  finally { f.socket.destroy(); }
});

test("approved display catalog uses exact reviewed INR prices; production plan creates zero stock only", () => {
  assert(seedProducts.every(approvedPortfolioPrice)); assert.equal(Object.keys(portfolioPrices).length, 8);
  assert(!approvedPortfolioPrice({ ...seedProducts[0], currency: "USD" }));
  assert(!approvedPortfolioPrice({ ...seedProducts[0], priceMinor: seedProducts[0].priceMinor + 1 }));
  const plan = productionCatalogPlan();
  assert.equal((plan.match(/INSERT INTO public\."Inventory"/g) ?? []).length, 8);
  for (const line of plan.split("\n").filter(s => s.startsWith('INSERT INTO public."Inventory"'))) assert.match(line, /,0,now\(\)\);$/);
  assert(plan.includes("Production catalog must be empty"));
  assert(!/DELETE|TRUNCATE|DROP|ON CONFLICT|UPDATE public|USD/.test(plan));
  const grants = runtimeGrantsPlan(["Category","Product","ProductImage","ProductVariant","Inventory","User","Session","Account","Verification","AuthThrottle","Cart","CartItem","CartMerge","Address","Order","OrderItem","PaymentAttempt"]);
  assert(!grants.includes("_prisma_migrations"));
  assert(!/GRANT INSERT[^;]*(?:Inventory|Product|PaymentAttempt|Order")/.test(grants));
});

test("public catalog and cart cannot expose synthetic inventory; new checkout is blocked", () => {
  const previous = process.env.NODE_ENV;
  Reflect.set(process.env, "NODE_ENV", "production");
  try {
    const p = seedProducts[0];
    const variant = { id: "v", productId: "p", sku: p.sku, name: "Default", priceMinor: p.priceMinor, compareAtPriceMinor: p.compareAtPriceMinor, currency: "INR", isActive: true };
    const rows: CatalogRows = { categories: [{ id: "c", slug: "tech-audio", name: "Audio", description: "Demo" }],
      products: [{ id: "p", name: p.name, slug: p.slug, description: p.description, brand: p.brand, categoryId: "c", status: "ACTIVE", createdAt: new Date() }],
      variants: [variant], images: [], inventory: [{ variantId: "v", quantity: 20 }] };
    assert.equal(mapCatalog(rows).products[0].stock, 0);
    assert.equal(mapCatalog({ ...rows, variants: [{ ...variant, priceMinor: 1 }] }).products.length, 0);
    const cartVariant: CartVariant = { ...variant, inventory: { quantity: 20 }, product: { name: p.name, slug: p.slug, status: "ACTIVE", images: [] } };
    assert.equal(availableStock(cartVariant), 0);
    assert.deepEqual(mapCart([{ variantId: "v", quantity: 1 }], [cartVariant]).totals, []);
    assert.throws(() => priceCheckout("owner", [], []), /portfolio/);
    assert.equal(rows.inventory[0].quantity, 20); // display policy never changes records
  } finally { if (previous === undefined) Reflect.deleteProperty(process.env, "NODE_ENV"); else Reflect.set(process.env, "NODE_ENV", previous); }
});
