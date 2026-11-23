import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { AdminError, assertAdminRuntime, canAdmin, inventoryInput, listQuery, nextCatalogRevision, productInput, rupeesToPaise } from "./policy";
import { handleAdmin, type AdminDependencies } from "./http";
import { AdminRepository } from "./repository";
import { managedPublicationVariants } from "./publication";
import type { CatalogRows } from "@/lib/catalog-mapper";

const userId = randomUUID(), variantId = randomUUID();
function product() { return { operationId: randomUUID(), name: "Existing catalog item", slug: "catalog-item", brand: "", description: "", categoryId: randomUUID(), status: "DRAFT", variants: [{ sku: "CAT-01", name: "Standard", price: "129.01", compareAtPrice: "", isActive: true }], images: [] }; }
test("admin roles are deny-by-default and catalog staff cannot read customer data or fulfill", () => {
  assert(canAdmin("OWNER", "audit")); assert(canAdmin("CATALOG", "inventory-write")); assert(!canAdmin("CATALOG", "customers")); assert(!canAdmin("CATALOG", "fulfill")); assert(!canAdmin("OPERATIONS", "catalog-write")); assert(canAdmin("OPERATIONS", "fulfill")); assert(canAdmin("SUPPORT", "orders")); assert(!canAdmin("SUPPORT", "inventory-write")); assert(!canAdmin("CUSTOMER", "overview"));
});
test("administration rejects every dedicated demo runtime and defaults to disabled", () => {
  assert.throws(() => assertAdminRuntime({ NODE_ENV: "test" }), AdminError);
  const local: NodeJS.ProcessEnv = { NODE_ENV: "test", COMMERCEHUB_ADMIN_ENABLED: "true", DATABASE_URL: "postgresql://local:synthetic@localhost/commercehub_dev" };
  assert.equal(assertAdminRuntime(local), "commercehub_dev");
  for (const patch of [{ DEMO_SERVICE_RUNTIME: "isolated-demo-v1" }, { DEMO_DATABASE_URL: "isolated" }, { DEMO_BACKEND_ORIGIN: "isolated" }, { DATABASE_URL: "postgresql://local:synthetic@localhost/commercehub_demo" }, { DATABASE_URL: "postgresql://local:synthetic@localhost/commercehub_test" }]) assert.throws(() => assertAdminRuntime({ ...local, ...patch }), AdminError);
});
test("new prices use exact integer paise, reject floating-point notation and never accept a currency override", () => {
  assert.equal(rupeesToPaise("129.01"), 12901); assert.equal(rupeesToPaise("1.1"), 110); assert.equal(rupeesToPaise("21474836.47"), 2147483647);
  for (const value of ["0.99", "1.001", "1e3", "-1", "01.00", "21474836.48", 129.01]) assert.throws(() => rupeesToPaise(value), AdminError);
  assert.equal(productInput(product()).variants[0].priceMinor, 12901);
  assert.throws(() => productInput({ ...product(), currency: "USD" }), AdminError);
});
test("publication requires actual images and active variants; stock/payment fields cannot be smuggled into product edits", () => {
  const p = product(); assert.throws(() => productInput({ ...p, status: "ACTIVE" }), AdminError);
  for (const url of ["https://example.test/photo.jpg", "/api/auth/session", "/images/../private.jpg", "/images/photo.svg", "/images/photo.jpg?x=1"]) assert.throws(() => productInput({ ...p, images: [{ url, altText: "Photo" }] }), AdminError);
  assert.throws(() => productInput({ ...p, stock: 99 }), AdminError);
  assert.throws(() => productInput({ ...p, variants: [{ ...p.variants[0], quantity: 10 }] }), AdminError);
  assert.throws(() => productInput({ ...p, slug: "demo-reused" }), AdminError);
  assert.equal(productInput({ ...p, status: "ACTIVE", images: [{ url: "/images/lamp.jpg", altText: "Lamp" }] }).status, "ACTIVE");
});
test("pagination, duplicate query parameters, dates, reasons and integer adjustments are bounded", () => {
  assert.equal(listQuery(new URLSearchParams("page=2&q=lamp")).skip, 25);
  for (const q of ["page=-1", "page=1&page=2", "from=2026-02-30", "from=2026-11-24&to=2026-11-23", "limit=100000"]) assert.throws(() => listQuery(new URLSearchParams(q)), AdminError);
  const p = { operationId: randomUUID(), variantId, delta: 1, expectedQuantity: 2, reason: "Received stock" };
  for (const patch of [{ delta: 0 }, { delta: 0.5 }, { expectedQuantity: -1 }, { reason: "" }, { quantity: 99 }]) assert.throws(() => inventoryInput({ ...p, ...patch }), AdminError);
});
test("catalog revision advances for same-millisecond saves and a backwards application clock", () => {
  const before = new Date("2026-11-23T12:00:00.000Z");
  assert.equal(nextCatalogRevision(before, before.getTime()).getTime(), before.getTime() + 1);
  assert.equal(nextCatalogRevision(before, before.getTime() - 1000).getTime(), before.getTime() + 1);
  assert.equal(nextCatalogRevision(before, before.getTime() + 1000).getTime(), before.getTime() + 1000);
});
function dependencies(): AdminDependencies & { calls: { repo: number; consume: number } } {
  const calls = { repo: 0, consume: 0 };
  return { calls, config: () => ({ origin: "https://store.example" }), customer: async () => ({ id: userId, name: "Synthetic staff", email: "staff@example.test", emailVerified: true, adminSessionId: "offline-session" }), repository: () => { calls.repo++; return { read: async () => null, session: async () => ({ role: "SUPPORT" }) } as unknown as AdminRepository; }, consume: async () => { calls.consume++; return true; }, assets: async () => [], validateImages: async () => {} };
}
const req = (method = "GET", payload?: unknown, extra: Record<string, string> = {}) => new Request("https://store.example/api/admin/session", { method, headers: { Origin: "https://store.example", "Content-Type": "application/json", "x-admin-session": "offline-session", ...extra }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
test("anonymous, unverified and cross-origin admin requests are rejected before database access", async () => {
  for (const kind of ["anonymous", "unverified", "cross-origin", "same-site"] as const) {
    const d = dependencies(); if (kind === "anonymous") d.customer = async () => null;
    if (kind === "unverified") d.customer = async () => ({ id: userId, name: "", email: "staff@example.test", emailVerified: false, adminSessionId: "offline-session" });
    const r = await handleAdmin(req("GET", undefined, kind === "cross-origin" ? { Origin: "https://other.example" } : kind === "same-site" ? { "Sec-Fetch-Site": "same-site" } : {}), ["session"], d);
    assert.equal(r.status, kind === "anonymous" ? 401 : 403); assert.equal(d.calls.repo, 0);
    assert.match(r.headers.get("cache-control")!, /no-store/);
  }
});
test("role rejection precedes throttling and parsing; unexpected errors never disclose secrets", async () => {
  const d = dependencies(); d.repository = () => ({ read: async () => { throw new AdminError("Staff access required.", 403); } }) as unknown as AdminRepository;
  assert.equal((await handleAdmin(req("POST", { operationId: randomUUID() }), ["inventory"], d)).status, 403); assert.equal(d.calls.consume, 0);
  d.config = () => { throw Error("private-provider-credential"); };
  const r = await handleAdmin(req(), ["session"], d); assert.equal(r.status, 503); assert(!(await r.text()).includes("private-provider-credential"));
});
test("a delayed mutation from a different staff session is rejected before role/database access", async () => {
  const d = dependencies();
  const response = await handleAdmin(req("POST", {}, { "x-admin-session": "previous-session" }), ["inventory"], d);
  assert.equal(response.status, 409); assert.equal(d.calls.repo, 0); assert.equal(d.calls.consume, 0);
  assert.equal((await handleAdmin(req("GET", undefined, { Host: "unapproved.example" }), ["session"], d)).status, 403);
});
test("no admin HTTP operation can directly mark orders paid or inject payment evidence", async () => {
  const d = dependencies();
  const r = await handleAdmin(req("PATCH", { operationId: randomUUID(), action: "PAID", version: 1 }), ["orders", randomUUID()], d);
  assert.equal(r.status, 400);
  assert.equal((await handleAdmin(req("PATCH", { operationId: randomUUID(), action: "fulfill", version: 1, paymentReference: "pay_forged" }), ["orders", randomUUID()], d)).status, 400);
});
function inventoryStore() {
  let quantity = 2, failAudit = false, ownerVerified = true; let role = "CATALOG"; const audits = new Map<string, { requestHash: string; result: unknown }>();
  const tx = {
    $queryRaw: async (parts: TemplateStringsArray, ...values: unknown[]) => { const sql = parts.join("?"); if (sql.includes("current_database")) return [{ name: "commercehub_production" }]; if (sql.includes('"AdminMembership"')) return role ? [{ role, ownerVerified }] : []; if (sql.includes('FROM public."AdminAudit"')) return audits.has(String(values[1])) ? [audits.get(String(values[1]))] : []; return []; },
    $executeRaw: async (parts: TemplateStringsArray, ...values: unknown[]) => { if (parts.join("").includes("SET TRANSACTION READ ONLY")) return 0; if (failAudit) throw Error("AUDIT_WRITE_FAILED"); audits.set(String(values[1]), { requestHash: String(values[4]), result: JSON.parse(String(values[7])) }); return 1; },
    inventory: { findFirst: async () => ({ id: randomUUID(), quantity }), update: async ({ data }: { data: { quantity: number } }) => { quantity = data.quantity; } },
  };
  const db = { $transaction: async (work: (tx: unknown) => Promise<unknown>) => { const before = quantity; const saved = new Map(audits); try { return await work(tx); } catch (e) { quantity = before; audits.clear(); for (const [k, v] of saved) audits.set(k, v); throw e; } } } as unknown as PrismaClient;
  return { repo: new AdminRepository(() => db), quantity: () => quantity, audits, fail: () => { failAudit = true; }, revoke: () => { role = ""; }, removeOwner: () => { ownerVerified = false; } };
}
test("audited stock adjustment is idempotent, preserves baseline expectations and rejects conflicting reuse", async () => {
  const s = inventoryStore(), input = { operationId: randomUUID(), variantId, delta: 3, expectedQuantity: 2, reason: "Restock" };
  await s.repo.adjustInventory(userId, input); assert.equal(s.quantity(), 5); assert.equal(s.audits.size, 1);
  await s.repo.adjustInventory(userId, input); assert.equal(s.quantity(), 5); assert.equal(s.audits.size, 1);
  await assert.rejects(() => s.repo.adjustInventory(userId, { ...input, delta: 4 }), /already used/);
  await assert.rejects(() => s.repo.adjustInventory(userId, { ...input, operationId: randomUUID() }), /Stock changed/);
  assert.equal(s.quantity(), 5);
  s.revoke(); await assert.rejects(() => s.repo.adjustInventory(userId, input), /OWNER assignment/);
});
test("negative stock and audit failures leave inventory unchanged", async () => {
  const s = inventoryStore(), input = { operationId: randomUUID(), variantId, delta: -3, expectedQuantity: 2, reason: "Correction" };
  await assert.rejects(() => s.repo.adjustInventory(userId, input), /invalid stock/); assert.equal(s.quantity(), 2);
  s.fail(); await assert.rejects(() => s.repo.adjustInventory(userId, { ...input, delta: 1 }), /AUDIT_WRITE_FAILED/); assert.equal(s.quantity(), 2); assert.equal(s.audits.size, 0);
});
test("all admin reads and writes remain closed without a verified OWNER even for catalog staff", async () => {
  const s = inventoryStore(); s.removeOwner();
  await assert.rejects(() => s.repo.session(userId), /OWNER assignment/);
  await assert.rejects(() => s.repo.adjustInventory(userId, { operationId: randomUUID(), variantId, delta: 1, expectedQuantity: 2, reason: "Receive" }), /OWNER assignment/);
  assert.equal(s.quantity(), 2); assert.equal(s.audits.size, 0);
});
test("staff authorization works with SELECT-only membership privileges and read transactions are read-only", async () => {
  let readOnly = false;
  const tx = {
    $executeRaw: async (sql: TemplateStringsArray) => { if (sql.join("").includes("SET TRANSACTION READ ONLY")) readOnly = true; return 0; },
    $queryRaw: async (parts: TemplateStringsArray) => {
      const sql = parts.join("?");
      if (sql.includes('"AdminMembership"') && /FOR\s+(?:KEY\s+)?SHARE|FOR\s+UPDATE/i.test(sql)) throw Object.assign(new Error("Membership UPDATE privilege forbidden"), { code: "42501" });
      if (sql.includes("current_database")) return [{ name: "commercehub_production" }];
      assert(readOnly); return [{ role: "OWNER", ownerVerified: true }];
    },
  };
  const db = { $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(tx) } as unknown as PrismaClient;
  assert.deepEqual(await new AdminRepository(() => db).session(userId), { role: "OWNER" });
  assert(readOnly);
});
test("admin publication matches JSONB snapshots regardless of key order and rejects changed images, prices or identities", () => {
  const p = { id: randomUUID(), name: "Catalog item", slug: "catalog-item", brand: "", description: "", categoryId: randomUUID(), status: "ACTIVE", createdAt: new Date() };
  const image = { id: randomUUID(), productId: p.id, url: "/images/lamp.jpg", altText: "Lamp", position: 0 };
  const variant = { id: variantId, productId: p.id, sku: "CAT-1", name: "Standard", priceMinor: 12901, compareAtPriceMinor: null, currency: "INR", isActive: true };
  const rows: Pick<CatalogRows, "products" | "images" | "variants"> = { products: [p], images: [image], variants: [variant] };
  const snapshot = { ...p, images: [{ position: 0, altText: "Lamp", url: "/images/lamp.jpg" }], variants: [variant] };
  assert.equal(managedPublicationVariants(rows, [{ resourceId: p.id, after: snapshot }]).length, 1);
  for (const patch of [{ id: randomUUID() }, { name: "Changed name" }, { status: "DRAFT" }, { images: [{ position: 0, altText: "Other", url: "/images/lamp.jpg" }] }, { variants: [{ ...variant, priceMinor: 100 }] }]) assert.equal(managedPublicationVariants(rows, [{ resourceId: p.id, after: { ...snapshot, ...patch } }]).length, 0);
});
test("fulfillment changes only fulfillment metadata, rejects incomplete capture evidence and preserves historical USD", async () => {
  const original = { id: randomUUID(), status: "PAID", version: 3, snapshotSealed: true, currency: "USD", totalMinor: 12901, paymentReference: "pay_historical", paymentVerifiedAt: new Date(), inventoryCommittedAt: new Date(), paymentAttempts: [{ gatewayOrderId: "order_historical", gatewayPaymentId: "pay_historical", amountMinor: 12901, currency: "USD", status: "CAPTURED", verifiedAt: new Date() }] };
  for (const kind of ["valid", "unpaid", "unverified", "wrongAmount", "wrongCurrency", "stale"] as const) {
    const order = structuredClone(original); let writes = 0;
    if (kind === "unpaid") order.status = "PENDING_PAYMENT";
    if (kind === "unverified") order.paymentAttempts[0].status = "READY";
    if (kind === "wrongAmount") order.paymentAttempts[0].amountMinor = 100;
    if (kind === "wrongCurrency") order.paymentAttempts[0].currency = "INR";
    const tx = {
      $queryRaw: async (p: TemplateStringsArray) => { const sql = p.join("?"); return sql.includes("current_database") ? [{ name: "commercehub_production" }] : sql.includes('"AdminMembership"') ? [{ role: "OPERATIONS", ownerVerified: true }] : []; },
      $executeRaw: async () => 1,
      order: { findUnique: async () => order, update: async ({ data }: { data: Record<string, unknown> }) => { assert.deepEqual(Object.keys(data).sort(), ["fulfilledAt", "status", "version"]); writes++; } },
    };
    const repo = new AdminRepository(() => ({ $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(tx) }) as unknown as PrismaClient);
    const run = () => repo.fulfill(userId, order.id, randomUUID(), kind === "stale" ? 2 : 3);
    if (kind === "valid") { await run(); assert.equal(writes, 1); assert.equal(order.currency, "USD"); assert.equal(order.totalMinor, 12901); }
    else { await assert.rejects(run, /capture-verified/); assert.equal(writes, 0); }
  }
});
