// Explicit --preflight reads metadata only; --run bootstraps/tests an EMPTY target.
// --continue tests a migrated target; --preflight-continue verifies it read-only.
// Default: offline config checks only. Never load/change the normal DATABASE_URL.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { checkoutTestConfig, reviewedTestMigrations, checkoutTestPreflight, checkoutTestContinuationPreflight } from "./checkout-test-config.mjs";
import { cleanupFixtureCartItems, finishConcurrent, installTestNetworkGuard, isolatedTestEnvironment, warmTestPool, testPoolOptions, testTransactionBudget, withTestTransactionBudget, safeFailure } from "./checkout-test-runtime.mjs";

async function main() {
  assert.notEqual(process.env.VERCEL, "1", "Isolated test scripts are forbidden on Vercel");
  assert.notEqual(process.env.NODE_ENV, "production", "Isolated tests require a non-production process");
  const config = await checkoutTestConfig();
  if (!config) {
    console.log("BLOCKED: enter the private test URL in .env.test.local. No connection or SQL executed.");
    process.exitCode = 2;
    return;
  }
  const { connectionString, database } = config;
  console.log("PASS: local test database/role, pinned direct Neon hostname, verify-full TLS and commercehub-test project confirmation guards.");
  const migrations = await reviewedTestMigrations();
  console.log("PASS: all five migration fingerprints and migration directory list match the reviewed files.");
  const mode = process.argv[2] ?? "--check-config";
  assert.equal(process.argv.slice(2).length <= 1, true);
  assert(["--check-config", "--preflight", "--run", "--continue", "--preflight-continue"].includes(mode));
  if (mode === "--check-config") {
    console.log("PASS: offline test configuration and reviewed local SQL fingerprints. No connection or SQL executed; live readiness remains unverified.");
    return;
  }

  // Direct invocations also fail closed: never retain an application fallback
  // URL or pg environment defaults. Preserve the caller's environment on disk.
  const isolated = isolatedTestEnvironment(process.env);
  for (const key of Object.keys(process.env)) if (!(key in isolated)) delete process.env[key];
  // NODE_OPTIONS must already have been applied by Node at process startup;
  // assigning it here cannot enable the react-server condition retroactively.
  process.env.COMMERCEHUB_PAYMENTS_ENABLED = isolated.COMMERCEHUB_PAYMENTS_ENABLED;
  process.env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED = isolated.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED;

  if (["--run", "--continue"].includes(mode)) {
    assert.equal(process.env.NODE_OPTIONS, "--conditions=react-server", "Use the scoped test launcher");
    assert.equal(process.env.COMMERCEHUB_PAYMENTS_ENABLED, "false");
    assert.equal(process.env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED, "false");
  }
  installTestNetworkGuard(new URL(connectionString).hostname);
  const continuing = ["--continue", "--preflight-continue"].includes(mode);
  const runId = randomUUID();
  const fixtureCartItems = [];
  console.log("INFO: test-run namespace", runId);
  const { default: pg } = await import("pg");
  if (continuing) {
    // An async, awaited pg.Pool onConnect hook is required to verify every
    // physical connection before any SQL/Prisma code can borrow it.
    const pgPackage = JSON.parse(await readFile(new URL("../node_modules/pg/package.json", import.meta.url), "utf8"));
    const match = /^(\d+)\.(\d+)\./.exec(pgPackage.version ?? "");
    assert(match && (Number(match[1]) > 8 || (Number(match[1]) === 8 && Number(match[2]) >= 20)),
      "TEST_REQUIRES_PG_ONCONNECT_8_20_OR_NEWER");
  }
  const pool = new pg.Pool({ connectionString, ...testPoolOptions,
    // Verify every new physical continuation connection BEFORE it is handed to
    // raw SQL or Prisma. Use a borrowed client facade, never release it here.
    onConnect: continuing ? async client => {
      const started = performance.now();
      await checkoutTestContinuationPreflight({
        options: { connectionString },
        connect: async () => ({
          connection: client.connection, connectionParameters: client.connectionParameters,
          query: client.query.bind(client), release() {},
        }),
      }, database);
      console.log("INFO: physical test connection verified", { elapsedMs: Math.round(performance.now() - started) });
    } : undefined,
  });
  pool.on("error", () => { console.error("FAIL: test database connection lost (details suppressed)."); process.exitCode = 1; });
  let prisma;
  let stage = "target safety checks";
  let failures = 0;
  try {
    await (continuing ? checkoutTestContinuationPreflight : checkoutTestPreflight)(pool, database,
      (label, passed) => console.log(`${passed ? "PASS" : "FAIL"}: ${label}`),
      message => console.log(`INFO: ${message}`));
    console.log(`PASS: live target identity, TLS, restricted role and ${continuing ? "completed migration/schema verification" : "empty migration/object history"}.`);
    if (["--preflight", "--preflight-continue"].includes(mode)) return;
    for (const migration of continuing ? [] : migrations) {
      stage = `migration ${migration.name}`;
      await pool.query(migration.sql);
      console.log(`PASS: applied ${migration.name} ONLY to commercehub_test`);
    }
    if (!continuing) console.log("PASS: exact migration SQL compiled and applied ONLY to the confirmed empty test database.");
    if (continuing) {
      stage = "read-only connection verification for concurrent test pool";
      // Warm all physical test connections with bounded concurrency. Each new
      // connection still runs the complete awaited onConnect safety preflight;
      // no fixture writes happen before every connection has passed.
      await warmTestPool(pool, testPoolOptions.max);
      console.log("PASS: all concurrent test-pool connections verified before fixture writes");
    }
    stage = "isolated test Prisma client setup";
    // tsx may load .ts modules as CommonJS in this project; normalize interop.
    const moduleValue = module => module.default ?? module;
    const { PrismaClient } = moduleValue(await import("../src/generated/prisma/client.ts"));
    const { PrismaPg } = await import("@prisma/adapter-pg");
    // Supply the test client to the existing server store in THIS process only.
    // Application environment files are never loaded; DATABASE_URL is absent.
    assert.equal(globalThis.commerceHubPrisma, undefined);
    prisma = withTestTransactionBudget(new PrismaClient({ adapter: new PrismaPg(pool), log: [] }));
    console.log("INFO: synthetic test transaction budgets (ms)", testTransactionBudget, "; production transaction limits unchanged.");
    globalThis.commerceHubPrisma = prisma;
    const { getPrisma } = moduleValue(await import("../src/lib/prisma.ts"));
    assert.equal(getPrisma(), prisma, "Services must use the isolated test client");
    const { prismaOrderStore: store } = moduleValue(await import("../src/lib/orders/prisma-store.ts"));
    const { checkoutData, createPendingOrder, ownedOrder, cancelPendingOrder } = moduleValue(await import("../src/lib/orders/service.ts"));
    stage = "isolated synthetic fixtures";
    const owner = randomUUID(), other = randomUUID();
    await prisma.user.createMany({ data: [owner, other].map(id => ({ id, name: "Integration Fixture", email: `${runId}.${id}@example.invalid`, emailVerified: true })) });
    const category = await prisma.category.create({ data: { name: "Integration", slug: `integration-${runId}` } });
    const product = await prisma.product.create({ data: { name: "Integration Product", slug: `integration-${runId}`, status: "ACTIVE", categoryId: category.id } });
    const variant = await prisma.productVariant.create({ data: { productId: product.id, sku: `TEST-${randomUUID()}`, name: "Default", priceMinor: 12901, currency: "INR", inventory: { create: { quantity: 10 } } } });
    async function fixtureCart(userId, variantId) {
      const cart = await prisma.cart.create({ data: { userId, items: { create: { variantId, quantity: 2 } } }, include: { items: true } });
      fixtureCartItems.push(...cart.items.map(({ id, cartId, variantId }) => ({ id, cartId, variantId })));
    }
    await fixtureCart(owner, variant.id);
    await fixtureCart(other, variant.id);
    const shipping = { fullName: "Test Customer", line1: "123 Example Street", line2: "", city: "Example City", region: "KA", postalCode: "560001", country: "IN" };
    async function input(user = owner) {
      const data = await checkoutData(store, user, "fixture@example.invalid");
      assert(data.quote);
      return { idempotencyKey: randomUUID(), quoteHash: data.quote.quoteHash, shipping, contactEmail: "fixture@example.invalid", contactPhone: "+919876543210", saveAddress: false };
    }
    async function check(label, work) {
      stage = label;
      const started = performance.now();
      try { await work(); console.log(`PASS: ${label}`); }
      catch (error) {
        failures++;
        console.error(`FAIL: ${label}`, { ...safeFailure(error), elapsedMs: Math.round(performance.now() - started), poolTotal: pool.totalCount, poolIdle: pool.idleCount, poolWaiting: pool.waitingCount });
        throw error;
      }
    }
    async function atomic(work) {
      const client = await pool.connect();
      try { await client.query("BEGIN"); const result = await work(client); await client.query("COMMIT"); return result; }
      catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
    }
    async function rawParent(client, overrides = {}) {
      const id = randomUUID();
      const values = { userId: owner, total: 12901, subtotal: 12901, currency: "INR", addressId: null, createdAt: new Date(), expiresAt: new Date(Date.now() + 1800000), ...overrides };
      await client.query(`INSERT INTO "Order" ("id","userId","idempotencyKey","requestHash","quoteHash","activeCheckoutKey","currency","subtotalMinor","totalMinor","pricingPolicyVersion","contactEmail","contactPhone","shippingSnapshot","expiresAt","updatedAt","addressId","createdAt")
        VALUES ($1,$2,$3,$4,$4,$5,$12,$6,$7,'integration-test','fixture@example.invalid','+919876543210',$8,$9,now(),$10,$11)`,
      [id, values.userId, randomUUID(), "a".repeat(64), randomUUID().replaceAll("-", ""), values.subtotal, values.total, JSON.stringify(shipping), values.expiresAt, values.addressId, values.createdAt, values.currency]);
      return id;
    }
    async function rawItem(client, id, itemVariant = variant.id, currency = "INR") {
      await client.query(`INSERT INTO "OrderItem" ("orderId","variantId","productId","productName","productSlug","variantName","sku","imageUrl","imageAlt","quantity","unitPriceMinor","currency","lineTotalMinor")
        VALUES ($1,$2,$3,'Fixture','fixture','Default','FIXTURE','/images/product-placeholder.svg','Fixture',1,12901,$4,12901)`, [id, itemVariant, product.id, currency]);
    }
    const constraint = error => error?.code === "23514";
    let original, body;
    await check("Prisma valid create, Indian phone, sealed INR snapshots and no stock/cart effects", async () => {
      body = await input(); original = await createPendingOrder(store, owner, body);
      assert.equal(original.totalMinor, 25802); assert.equal(original.currency, "INR");
      assert.equal(original.contactPhone, "+919876543210"); assert.equal(original.status, "PENDING_PAYMENT");
      assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: original.id } })).snapshotSealed, true);
      assert.equal((await prisma.inventory.findUniqueOrThrow({ where: { variantId: variant.id } })).quantity, 10);
      assert.equal((await prisma.cartItem.findFirstOrThrow({ where: { cart: { userId: owner } } })).quantity, 2);
    });
    await check("SQL rejects invalid total and inconsistent item subtotal", async () => {
      await assert.rejects(() => atomic(client => rawParent(client, { total: 1 })), constraint);
      await assert.rejects(() => atomic(async client => { const id = await rawParent(client, { total: 13000, subtotal: 13000 }); await rawItem(client, id); await client.query('UPDATE "Order" SET "snapshotSealed"=true WHERE id=$1', [id]); }), constraint);
    });
    await check("deferred trigger rejects empty sealed and unsealed orders", async () => {
      await assert.rejects(() => atomic(async client => { const id = await rawParent(client, { total: 0, subtotal: 0 }); await client.query('UPDATE "Order" SET "snapshotSealed"=true WHERE id=$1', [id]); }), constraint);
      await assert.rejects(() => atomic(async client => { const id = await rawParent(client); await rawItem(client, id); }), constraint);
    });
    await check("duplicate request returns original; changed payload and different key are rejected", async () => {
      assert.equal((await createPendingOrder(store, owner, body)).id, original.id);
      await assert.rejects(() => createPendingOrder(store, owner, { ...body, contactPhone: "+12025550124" }), error => error.status === 409);
      await assert.rejects(() => createPendingOrder(store, owner, { ...body, idempotencyKey: randomUUID() }), error => error.status === 409);
    });
    await check("foreign order/address ownership denied in service and address SQL guard", async () => {
      await assert.rejects(() => ownedOrder(store, other, original.id), error => error.status === 404);
      await assert.rejects(() => cancelPendingOrder(store, other, original.id), error => error.status === 404);
      assert.deepEqual((await store.history(other)).orders, []);
      const address = await prisma.address.create({ data: { ...shipping, userId: other } });
      const foreign = { ...await input(), addressId: address.id, shipping: undefined };
      await cancelPendingOrder(store, owner, original.id);
      await assert.rejects(() => createPendingOrder(store, owner, foreign), error => error.status === 404);
      await assert.rejects(() => atomic(client => rawParent(client, { addressId: address.id })), constraint);
    });
    await check("forbidden item/order snapshot edits, inserts, deletion and reopening are rejected", async () => {
      for (const sql of [
        'UPDATE "Order" SET "contactPhone"=\'+12025550124\' WHERE id=$1',
        'UPDATE "Order" SET "snapshotSealed"=false WHERE id=$1',
        'UPDATE "OrderItem" SET "quantity"=3,"lineTotalMinor"=38700 WHERE "orderId"=$1',
        'DELETE FROM "OrderItem" WHERE "orderId"=$1', 'DELETE FROM "Order" WHERE id=$1',
      ]) await assert.rejects(() => pool.query(sql, [original.id]), constraint);
      await assert.rejects(() => atomic(client => rawItem(client, original.id)), constraint);
    });
    await check("cancellation is idempotent, versioned, releases guard; terminal reversal rejected", async () => {
      const cancelled = await cancelPendingOrder(store, owner, original.id);
      assert.equal(cancelled.status, "CANCELLED"); assert.equal(cancelled.version, 1);
      assert.deepEqual(await cancelPendingOrder(store, owner, original.id), cancelled);
      const row = await prisma.order.findUniqueOrThrow({ where: { id: original.id } }); assert.equal(row.activeCheckoutKey, null);
      await assert.rejects(() => pool.query('UPDATE "Order" SET status=\'PENDING_PAYMENT\',version=version+1,"activeCheckoutKey"=$2,"cancelledAt"=null WHERE id=$1', [original.id, "b".repeat(64)]), constraint);
    });
    await check("multi-connection same-key submissions create exactly one order/address", async () => {
      const request = { ...await input(), saveAddress: true };
      const before = await prisma.order.count({ where: { userId: owner } });
      const addresses = await prisma.address.count({ where: { userId: owner } });
      const results = await finishConcurrent(Array.from({ length: 8 }, () => createPendingOrder(store, owner, request)));
      assert.equal(new Set(results.map(row => row.id)).size, 1);
      assert.equal(await prisma.order.count({ where: { userId: owner } }), before + 1);
      assert.equal(await prisma.address.count({ where: { userId: owner } }), addresses + 1);
      await cancelPendingOrder(store, owner, results[0].id);
    });
    await check("multi-connection different-key submissions permit one active checkout", async () => {
      const request = await input();
      const results = await Promise.allSettled(Array.from({ length: 8 }, () => createPendingOrder(store, owner, { ...request, idempotencyKey: randomUUID() })));
      const accepted = results.filter(result => result.status === "fulfilled"); assert.equal(accepted.length, 1);
      for (const result of results.filter(result => result.status === "rejected")) assert.equal(result.reason.status, 409);
      await cancelPendingOrder(store, owner, accepted[0].value.id);
    });
    await check("insufficient stock prevents order and address persistence", async () => {
      const request = { ...await input(), saveAddress: true };
      const before = await prisma.order.count({ where: { userId: owner } }); const addresses = await prisma.address.count({ where: { userId: owner } });
      await prisma.inventory.update({ where: { variantId: variant.id }, data: { quantity: 1 } });
      await assert.rejects(() => createPendingOrder(store, owner, request), error => error.status === 409);
      assert.equal(await prisma.order.count({ where: { userId: owner } }), before); assert.equal(await prisma.address.count({ where: { userId: owner } }), addresses);
    });
    await check("expired pending snapshots remain readable, cannot extend expiry, and can be cancelled before a new checkout", async () => {
      const id = await atomic(async client => {
        const id = await rawParent(client, { createdAt: new Date(Date.now() - 3600000), expiresAt: new Date(Date.now() - 1800000) });
        await rawItem(client, id); await client.query('UPDATE "Order" SET "snapshotSealed"=true WHERE id=$1', [id]); return id;
      });
      assert.equal((await ownedOrder(store, owner, id)).status, "PENDING_PAYMENT");
      await assert.rejects(() => pool.query('UPDATE "Order" SET "expiresAt"=now()+interval \'1 hour\' WHERE id=$1', [id]), constraint);
      assert.equal((await cancelPendingOrder(store, owner, id)).status, "CANCELLED");
      // Restore only this runner's synthetic stock, then exercise the real service.
      await prisma.inventory.update({ where: { variantId: variant.id }, data: { quantity: 10 } });
      const fresh = await createPendingOrder(store, owner, await input());
      assert.notEqual(fresh.id, id); assert.equal(fresh.status, "PENDING_PAYMENT");
      assert.equal((await ownedOrder(store, owner, id)).status, "CANCELLED");
      await cancelPendingOrder(store, owner, fresh.id);
    });
    const deadlineRejected = error => error?.code === "23514" && error.message === "Expired order cannot accept payment";
    await check("wall-clock deadline rejects payment when transaction began before expiry", async () => {
      // Keep verification strictly BEFORE expiry so this isolates the clock guard.
      await assert.rejects(() => atomic(async client => {
        const timing = (await client.query("SELECT now() AS created, clock_timestamp()+interval '2 seconds' AS deadline")).rows[0];
        const id = await rawParent(client, { createdAt: timing.created, expiresAt: timing.deadline });
        await rawItem(client, id); await client.query('UPDATE "Order" SET "snapshotSealed"=true WHERE id=$1', [id]);
        const before = (await client.query('SELECT transaction_timestamp() < "expiresAt" AND clock_timestamp() < "expiresAt" AS valid FROM "Order" WHERE id=$1', [id])).rows[0];
        assert.equal(before.valid, true);
        await client.query("SELECT pg_sleep(greatest(0,extract(epoch FROM ($1::timestamptz-clock_timestamp())))+0.02)", [timing.deadline]);
        const crossed = (await client.query('SELECT transaction_timestamp() < "expiresAt" AND clock_timestamp() >= "expiresAt" AS valid FROM "Order" WHERE id=$1', [id])).rows[0];
        assert.equal(crossed.valid, true);
        await client.query(`UPDATE "Order" SET status='PAID',version=1,"activeCheckoutKey"=null,"paymentReference"=$2,"paymentVerifiedAt"="createdAt","inventoryCommittedAt"=clock_timestamp() WHERE id=$1`, [id, randomUUID()]);
        // Force rollback even if the invalid transition succeeds.
        throw Object.assign(new Error("deadline accepted"), { code: "TEST_DEADLINE_ACCEPTED" });
      }), deadlineRejected);
    });
    await check("real trigger rejects paymentVerifiedAt equal to expiresAt while wall clock is before expiry", async () => {
      await assert.rejects(() => atomic(async client => {
        const timing = (await client.query("SELECT now() AS created, clock_timestamp()+interval '1 minute' AS deadline")).rows[0];
        const id = await rawParent(client, { createdAt: timing.created, expiresAt: timing.deadline });
        await rawItem(client, id); await client.query('UPDATE "Order" SET "snapshotSealed"=true WHERE id=$1', [id]);
        assert.equal((await client.query('SELECT clock_timestamp() < "expiresAt" AS valid FROM "Order" WHERE id=$1', [id])).rows[0].valid, true);
        await client.query(`UPDATE "Order" SET status='PAID',version=1,"activeCheckoutKey"=null,"paymentReference"=$2,"paymentVerifiedAt"="expiresAt","inventoryCommittedAt"=clock_timestamp() WHERE id=$1`, [id, randomUUID()]);
        throw Object.assign(new Error("deadline equality accepted"), { code: "TEST_DEADLINE_ACCEPTED" });
      }), deadlineRejected);
    });
    await check("actual SQL guard predicate rejects exact clock/verification equality and permits strictly earlier values", async () => {
      // A live clock cannot reliably be scheduled at one precise timestamp.
      // Evaluate the exact migration predicate in PostgreSQL with bound instants;
      // the crossing/evidence-equality tests above exercise the unchanged trigger.
      const sql = await readFile(new URL("../prisma/migrations/20261118010000_checkout_orders/migration.sql", import.meta.url), "utf8");
      const predicate = sql.match(/IF (NEW\."paymentVerifiedAt"[^\n]+) THEN/)?.[1]; assert(predicate);
      const expression = predicate.replaceAll('NEW."paymentVerifiedAt"', "$1::timestamptz").replaceAll('OLD."expiresAt"', "$2::timestamptz").replaceAll("clock_timestamp()", "$3::timestamptz");
      const before = "2030-01-01T00:00:00.000Z", expiry = "2030-01-01T00:00:00.001Z", after = "2030-01-01T00:00:00.002Z";
      for (const [verified, clock, rejected] of [[before, before, false], [before, expiry, true], [before, after, true], [expiry, before, true], [after, before, true]]) {
        const result = await pool.query(`SELECT (${expression}) AS rejected`, [verified, expiry, clock]);
        assert.equal(result.rows[0].rejected, rejected);
      }
    });

    // Payment integration acceptance tests.
    // Synthetic gateway IDs only: no Razorpay API calls.
    const paymentModule = moduleValue(
      await import("../src/lib/payments/prisma-settlement.ts")
    );

    const {
      recordVerifiedCapture, recordCaptureForReconciliation,
    } = paymentModule;

    await check("historical USD snapshot recovery is separate from forbidden new USD checkout", async () => {
      const userId = randomUUID();
      await prisma.user.create({ data: { id: userId, name: "Legacy Synthetic", email: `${runId}.${userId}@example.invalid`, emailVerified: true } });
      const legacy = await prisma.productVariant.create({ data: { productId: product.id, sku: `LEGACY-${randomUUID()}`, priceMinor: 12901, currency: "USD", inventory: { create: { quantity: 10 } } } });
      await fixtureCart(userId, legacy.id);
      const unavailable = await checkoutData(store, userId, "fixture@example.invalid");
      assert.equal(unavailable.quote, null);
      await assert.rejects(() => createPendingOrder(store, userId, { ...body, idempotencyKey: randomUUID() }), error => error.status === 409);
      const id = await atomic(async client => {
        const id = await rawParent(client, { userId, currency: "USD" });
        await rawItem(client, id, legacy.id, "USD");
        await client.query('UPDATE "Order" SET "snapshotSealed"=true WHERE id=$1', [id]);
        return id;
      });
      const snapshot = await prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
      const gatewayOrderId = `order_${randomUUID().replaceAll("-", "")}`;
      const capture = { commerceOrderId: id, gatewayOrderId, gatewayPaymentId: `pay_${randomUUID().replaceAll("-", "")}`, amountMinor: 12901, currency: "USD" };
      await prisma.paymentAttempt.create({ data: { orderId: id, gatewayOrderId, amountMinor: 12901, currency: "USD", status: "READY" } });
      const { prismaPaymentStore } = moduleValue(await import("../src/lib/payments/prisma-store.ts"));
      await assert.rejects(() => prismaPaymentStore.reserve(userId, id));
      await assert.rejects(() => recordVerifiedCapture({ ...capture, currency: "INR" }), /PAYMENT_EVIDENCE_MISMATCH/);
      assert.equal(await recordVerifiedCapture(capture), "PAID");
      assert.equal(await recordVerifiedCapture(capture), "ALREADY_SETTLED");
      const recovered = await prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
      for (const key of ["currency", "subtotalMinor", "totalMinor", "shippingSnapshot", "items"]) assert.deepEqual(recovered[key], snapshot[key]);
      assert.equal((await prisma.inventory.findUniqueOrThrow({ where: { variantId: legacy.id } })).quantity, 9);
    });

    async function paymentFixture(options = {}) {
      const userId = randomUUID();

      await prisma.user.create({
        data: {
          id: userId,
          name: "Payment Test Customer",
          email: `${runId}.${userId}@example.invalid`,
          emailVerified: true,
        },
      });

      const testVariant = await prisma.productVariant.create({
        data: {
          productId: product.id,
          sku: `PAY-${randomUUID()}`,
          name: "Payment Test Variant",
          priceMinor: 12901,
          currency: "INR",
          inventory: {
            create: { quantity: 10 },
          },
        },
      });
      await fixtureCart(userId, testVariant.id);

      // Reuse the existing raw snapshot fixture for an already-expired order:
      // immutable createdAt/expiresAt cannot be edited after normal creation.
      const order = options.expired ? await atomic(async client => {
        const id = await rawParent(client, { userId, createdAt: new Date(Date.now() - 3600000), expiresAt: new Date(Date.now() - 60000) });
        await rawItem(client, id, testVariant.id);
        await client.query('UPDATE "Order" SET "snapshotSealed"=true WHERE id=$1', [id]);
        return { id, totalMinor: 12901 };
      }) : await createPendingOrder(store, userId, await input(userId));

      const gatewayOrderId =
        `order_${randomUUID().replaceAll("-", "")}`;

      const gatewayPaymentId =
        `pay_${randomUUID().replaceAll("-", "")}`;

      const { prismaPaymentStore } = moduleValue(await import("../src/lib/payments/prisma-store.ts"));
      if (options.expired) {
        const attempt = await prisma.paymentAttempt.create({ data: { orderId: order.id, gatewayOrderId, amountMinor: order.totalMinor, currency: "INR", status: "READY" } });
        return { order, attempt, capture: { commerceOrderId: order.id, gatewayOrderId, gatewayPaymentId, amountMinor: order.totalMinor, currency: "INR" }, userId, variantId: testVariant.id };
      }
      const reservation = await prismaPaymentStore.reserve(userId, order.id);
      assert.equal(reservation.newlyCreated, true);
      await prismaPaymentStore.markReady(reservation.id, gatewayOrderId);
      assert.equal((await prismaPaymentStore.reserve(userId, order.id)).newlyCreated, false);
      const attempt = await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: reservation.id } });

      const capture = {
        commerceOrderId: order.id,
        gatewayOrderId,
        gatewayPaymentId,
        amountMinor: order.totalMinor,
        currency: "INR",
      };

      return {
        order,
        attempt,
        capture,
        userId,
        variantId: testVariant.id,
      };
    }

    await check(
      "captured payment settles exactly once",
      async () => {
        const f = await paymentFixture();

        assert.equal(
          await recordVerifiedCapture(f.capture),
          "PAID"
        );

        const order = await prisma.order.findUniqueOrThrow({
          where: { id: f.order.id },
        });

        const inventory =
          await prisma.inventory.findUniqueOrThrow({
            where: { variantId: f.variantId },
          });

        const attempt =
          await prisma.paymentAttempt.findUniqueOrThrow({
            where: { id: f.attempt.id },
          });

        assert.equal(order.status, "PAID");
        assert.equal(inventory.quantity, 8);
        assert.equal(attempt.status, "CAPTURED");
        assert.equal(
          order.paymentReference,
          f.capture.gatewayPaymentId
        );

        assert.equal(
          await recordVerifiedCapture(f.capture),
          "ALREADY_SETTLED"
        );

        const inventoryAgain =
          await prisma.inventory.findUniqueOrThrow({
            where: { variantId: f.variantId },
          });

        assert.equal(inventoryAgain.quantity, 8);
      }
    );

    await check(
      "cancelled order preserves captured payment evidence",
      async () => {
        const f = await paymentFixture();

        await cancelPendingOrder(
          store,
          f.userId,
          f.order.id
        );

        assert.equal(
          await recordVerifiedCapture(f.capture),
          "RECONCILIATION_REQUIRED"
        );

        const order = await prisma.order.findUniqueOrThrow({
          where: { id: f.order.id },
        });

        const attempt =
          await prisma.paymentAttempt.findUniqueOrThrow({
            where: { id: f.attempt.id },
          });

        const inventory =
          await prisma.inventory.findUniqueOrThrow({
            where: { variantId: f.variantId },
          });

        assert.equal(order.status, "CANCELLED");
        assert.equal(
          attempt.status,
          "RECONCILIATION_REQUIRED"
        );
        assert.equal(
          attempt.gatewayPaymentId,
          f.capture.gatewayPaymentId
        );
        assert.equal(inventory.quantity, 10);
      }
    );

    await check(
      "insufficient stock requires reconciliation",
      async () => {
        const f = await paymentFixture();

        await prisma.inventory.update({
          where: { variantId: f.variantId },
          data: { quantity: 1 },
        });

        assert.equal(
          await recordVerifiedCapture(f.capture),
          "RECONCILIATION_REQUIRED"
        );

        const order = await prisma.order.findUniqueOrThrow({
          where: { id: f.order.id },
        });

        const attempt =
          await prisma.paymentAttempt.findUniqueOrThrow({
            where: { id: f.attempt.id },
          });

        const inventory =
          await prisma.inventory.findUniqueOrThrow({
            where: { variantId: f.variantId },
          });

        assert.equal(order.status, "PENDING_PAYMENT");
        assert.equal(
          attempt.status,
          "RECONCILIATION_REQUIRED"
        );
        assert.equal(inventory.quantity, 1);
      }
    );

    async function state(f) {
      return {
        order: await prisma.order.findUniqueOrThrow({ where: { id: f.order.id } }),
        attempt: await prisma.paymentAttempt.findUniqueOrThrow({ where: { id: f.attempt.id } }),
        inventory: await prisma.inventory.findUniqueOrThrow({ where: { variantId: f.variantId } }),
      };
    }
    await check("expired order reconciles without stock or order transition", async () => {
      const f = await paymentFixture({ expired: true });
      const before = await state(f);
      assert.equal(await recordVerifiedCapture(f.capture), "RECONCILIATION_REQUIRED");
      const after = await state(f);
      assert.deepEqual(after.order, before.order);
      assert.deepEqual(after.inventory, before.inventory);
      assert.equal(after.attempt.gatewayPaymentId, f.capture.gatewayPaymentId);
      assert.equal(after.attempt.status, "RECONCILIATION_REQUIRED");
      assert(after.attempt.verifiedAt);
    });
    await check("gateway order, payment, amount and currency mismatches roll back unchanged", async () => {
      const f = await paymentFixture();
      // A pre-bound synthetic payment allows testing conflict before settlement.
      await prisma.paymentAttempt.update({ where: { id: f.attempt.id }, data: { gatewayPaymentId: f.capture.gatewayPaymentId } });
      const before = await state(f);
      for (const patch of [
        { gatewayOrderId: "order_wrong" }, { gatewayPaymentId: "pay_wrong" },
        { amountMinor: f.capture.amountMinor + 1 }, { currency: "USD" },
      ]) {
        await assert.rejects(() => recordVerifiedCapture({ ...f.capture, ...patch }), /PAYMENT_(EVIDENCE_MISMATCH|ID_CONFLICT)/);
        assert.deepEqual(await state(f), before);
      }
    });
    await check("simultaneous captures commit one inventory decrement and one version", async () => {
      const f = await paymentFixture();
      const results = await finishConcurrent(Array.from({ length: 5 }, () => recordVerifiedCapture(f.capture)));
      assert.equal(results.filter(r => r === "PAID").length, 1);
      assert.equal(results.filter(r => r === "ALREADY_SETTLED").length, 4);
      const after = await state(f);
      assert.equal(after.inventory.quantity, 8);
      assert.equal(after.order.version, 1);
      assert.equal(after.attempt.status, "CAPTURED");
      const beforeConflict = await state(f);
      await assert.rejects(() => recordVerifiedCapture({ ...f.capture, gatewayPaymentId: "pay_conflict" }), /PAYMENT_ID_CONFLICT/);
      assert.deepEqual(await state(f), beforeConflict);
    });
    await check("late unique-payment failure rolls back stock/order then explicit reconciliation persists evidence", async () => {
      const settled = await paymentFixture();
      assert.equal(await recordVerifiedCapture(settled.capture), "PAID");
      const f = await paymentFixture();
      const before = await state(f);
      // Reusing another fixture's captured payment violates the real unique index
      // after inventory/order writes, proving the transaction rolls them back.
      await assert.rejects(() => recordVerifiedCapture({ ...f.capture, gatewayPaymentId: settled.capture.gatewayPaymentId }), error => error.code === "P2002");
      assert.deepEqual(await state(f), before);
      assert.equal(await recordCaptureForReconciliation(f.capture), "RECONCILIATION_REQUIRED");
      assert.equal(await recordCaptureForReconciliation(f.capture), "RECONCILIATION_REQUIRED");
      const after = await state(f);
      assert.deepEqual(after.order, before.order);
      assert.deepEqual(after.inventory, before.inventory);
      assert.equal(after.attempt.gatewayPaymentId, f.capture.gatewayPaymentId);
      assert.equal(after.attempt.status, "RECONCILIATION_REQUIRED");
      assert(after.attempt.verifiedAt);
      assert.equal(await recordVerifiedCapture(f.capture), "RECONCILIATION_REQUIRED");
    });

    console.log(`${failures ? "FAIL" : "PASS"}: PostgreSQL acceptance suite; ${failures} failed check(s). Retained immutable synthetic snapshots for review; safe run-scoped cart cleanup follows.`);
    if (failures) process.exitCode = 1;
  } catch (error) {
    if (stage === "read-only connection verification for concurrent test pool") {
      // Only print allowlisted diagnostic categories; pg messages may contain
      // endpoint names or other private connection details.
      const message = String(error?.message ?? "");
      const reason = /too many clients|remaining connection slots|connection limit/i.test(message)
        ? "connection_limit"
        : /timeout|timed out/i.test(message)
          ? "connection_or_verification_timeout"
          : /terminat|closed|reset/i.test(message)
            ? "connection_closed"
            : "other";
      console.error("INFO: concurrent pool verification failure", {
        ...safeFailure(error), reason, poolTotal: pool.totalCount,
        poolIdle: pool.idleCount, poolWaiting: pool.waitingCount,
      });
    }
    console.error(["--preflight", "--preflight-continue"].includes(mode)
      ? `FAIL: ${stage}. Stopped; no migrations, fixtures or integration tests executed. Private details suppressed.`
      : `FAIL: ${stage}. Details suppressed to protect credentials. Test database may contain partial migrations/fixtures; no reset attempted.`);
    process.exitCode = 1;
  } finally {
    try {
      if (prisma) {
        try {
          await cleanupFixtureCartItems(pool, fixtureCartItems);
          console.log("INFO: cleaned only recorded CartItem fixtures from namespace", runId, "; retained parent rows, snapshots and dependencies.");
        } catch (error) { console.error("FAIL: run-scoped cleanup failed; retained fixtures for review.", safeFailure(error)); process.exitCode = 1; }
        finally { delete globalThis.commerceHubPrisma; await prisma.$disconnect(); }
      }
    } finally { await pool.end(); }
  }
}
main().catch(() => { console.error("FAIL: test configuration or runner setup (details suppressed). No fallback to the application database."); process.exitCode = 1; });
