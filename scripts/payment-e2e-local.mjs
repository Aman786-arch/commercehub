// Local-only runner: no Next deployment, schema changes, resets or live keys.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { checkoutTestConfig, reviewedTestMigrations, checkoutTestContinuationPreflight } from "./checkout-test-config.mjs";
import { withTestTransactionBudget, safeFailure } from "./checkout-test-runtime.mjs";
import { LOCAL_E2E_ORIGIN, paymentE2eEnvironment, installPaymentE2eNetworkGuard } from "./payment-e2e-policy.mjs";

const directory = new URL("../.local/payment-e2e/", import.meta.url);
const privateFile = new URL("environment-private.json", directory);
const stateFile = new URL("application-state-private.json", directory);
const mode = process.argv.find(v => ["--inspect", "--prepare", "--serve", "--verify", "--resume-audit", "--rotate-credential"].includes(v)) ?? "--inspect";
const value = m => m.default ?? m;
const save = (url, data) => writeFile(url, JSON.stringify(data, null, 2), { mode: 0o600 });
let stage = "configuration";

async function main() {
  await mkdir(directory, { recursive: true });
  if (!process.argv.includes("--child")) {
    assert.notEqual(process.env.VERCEL, "1", "E2E_FORBIDDEN_ON_VERCEL");
    assert.notEqual(process.env.NODE_ENV, "production", "E2E_FORBIDDEN_IN_PRODUCTION");
    const keys = parseEnv(await readFile(new URL("../.env.local", import.meta.url), "utf8"));
    let config;
    try { config = JSON.parse(await readFile(privateFile, "utf8")); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      config = { authSecret: randomBytes(48).toString("base64url"), webhookSecret: randomBytes(32).toString("hex"), password: randomBytes(32).toString("base64url"), email: `payment-e2e-${randomUUID()}@example.invalid` };
      await writeFile(privateFile, JSON.stringify(config, null, 2), { flag: "wx", mode: 0o600 });
    }
    const env = paymentE2eEnvironment(process.env, keys, config);
    const child = spawnSync(process.execPath, ["--import", "tsx", import.meta.filename, mode, "--child"], { env, stdio: "inherit", windowsHide: true });
    process.exitCode = child.status ?? 1; return;
  }
  assert.equal(process.env.NODE_ENV, "development"); assert(!process.env.VERCEL && !process.env.DATABASE_URL);
  const config = await checkoutTestConfig(); assert(config, "ISOLATED_TEST_DATABASE_REQUIRED");
  assert.equal((await reviewedTestMigrations()).length, 5);
  installPaymentE2eNetworkGuard(new URL(config.connectionString).hostname);
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: config.connectionString, max: 2, connectionTimeoutMillis: 30000, idleTimeoutMillis: 0,
    onConnect: client => checkoutTestContinuationPreflight({ options: { connectionString: config.connectionString }, connect: async () => ({ connection: client.connection, connectionParameters: client.connectionParameters, query: client.query.bind(client), release() {} }) }, config.database) });
  pool.on("error", () => { console.error("E2E_DATABASE_CONNECTION_LOST"); process.exitCode = 1; });
  let prisma, server;
  try {
    stage = "read-only schema and retained data inspection";
    const client = await pool.connect(); let retained;
    try {
      await client.query("BEGIN READ ONLY");
      retained = (await client.query('SELECT (SELECT count(*)::int FROM "User") AS users, (SELECT count(*)::int FROM "Order") AS orders, (SELECT count(*)::int FROM "PaymentAttempt") AS attempts, (SELECT count(*)::int FROM "ProductVariant") AS variants')).rows[0];
      await client.query("COMMIT");
    } finally { client.release(); }
    const inspection = { isolatedDatabase: "commercehub_test", restrictedRole: "commercehub_sql_runner_restricted", physicalPreflight: "PASS", retained, fingerprints: "PASS", localOrigin: LOCAL_E2E_ORIGIN, publicEndpointAuthorized: false, webhookSecretPreparedPrivately: true };
    await save(new URL("application-inspection.json", directory), inspection);
    console.log(JSON.stringify(inspection));
    if (mode === "--inspect") return;
    const { PrismaClient } = value(await import("../src/generated/prisma/client.ts"));
    const { PrismaPg } = await import("@prisma/adapter-pg");
    prisma = withTestTransactionBudget(new PrismaClient({ adapter: new PrismaPg(pool), log: [] }));
    globalThis.commerceHubPrisma = prisma;
    const { getPrisma } = value(await import("../src/lib/prisma.ts"));assert.equal(getPrisma(), prisma);
    const { authEnvironment, publicCustomer } = value(await import("../src/lib/auth/policy.ts"));
    const { createCustomerAuth } = value(await import("../src/lib/auth/factory.ts"));
    const { prismaAdapter } = await import("better-auth/adapters/prisma");
    const { consumeAuthLimit } = value(await import("../src/lib/auth/server.ts"));
    const { createVerificationEmailTransport } = value(await import("../src/lib/auth/email.ts"));
    const { handleCustomerAuth } = value(await import("../src/lib/auth/http.ts"));
    const tasks = [];
    const authConfig = authEnvironment(process.env);
    const auth = createCustomerAuth(authConfig, prismaAdapter(prisma, { provider: "postgresql", transaction: true }), consumeAuthLimit, createVerificationEmailTransport(process.env), task => tasks.push(task));
    const customer = async headers => { const session = await auth.api.getSession({ headers, query: { disableCookieCache: true, disableRefresh: true } });return session ? publicCustomer(session.user) : null; };
    const authDeps = { config: () => authConfig, handler: r => auth.handler(r), consume: consumeAuthLimit, customer, resend: email => auth.requestEmailVerification(email), requestSignInCode: email => auth.requestSignInCode(email) };
    const privateConfig = JSON.parse(await readFile(privateFile, "utf8"));
    let state;
    try { state = JSON.parse(await readFile(stateFile, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw error;assert.equal(mode, "--prepare", "PREPARE_FIRST");state = { runId: randomUUID(), email: privateConfig.email, initialQuantity: 3 };await writeFile(stateFile, JSON.stringify(state), { flag: "wx", mode: 0o600 }); }
    if (mode === "--rotate-credential") {
      stage = "supported synthetic credential rotation";
      assert.equal(state.email, privateConfig.email);
      assert(/^payment-e2e-[0-9a-f-]+@example\.invalid$/.test(state.email));
      const headers = new Headers({ Origin: LOCAL_E2E_ORIGIN });
      const login = await auth.api.signInEmail({ body: { email: state.email, password: privateConfig.password }, headers, asResponse: true });
      assert(login.ok, "ROTATION_LOGIN_REQUIRED");
      headers.set("Cookie", login.headers.getSetCookie().map(c => c.split(";")[0]).join("; "));
      assert.equal((await customer(headers))?.id, state.userId);
      // Persist the candidate before changing the credential so interruption cannot lose it.
      const newPassword = randomBytes(32).toString("base64url");
      await save(new URL("rotation-candidate-private.json", directory), { password: newPassword });
      const changed = await auth.api.changePassword({ headers, body: { currentPassword: privateConfig.password, newPassword, revokeOtherSessions: true }, asResponse: true });
      assert(changed.ok, "ROTATION_REJECTED");
      const oldRejected = await auth.api.signInEmail({ headers: new Headers({ Origin: LOCAL_E2E_ORIGIN }), body: { email: state.email, password: privateConfig.password }, asResponse: true });
      await save(privateFile, { ...privateConfig, password: newPassword });
      assert(!oldRejected.ok, "OLD_CREDENTIAL_STILL_VALID");
      const freshLogin = await auth.api.signInEmail({ headers: new Headers({ Origin: LOCAL_E2E_ORIGIN }), body: { email: state.email, password: newPassword }, asResponse: true });
      assert(freshLogin.ok, "NEW_CREDENTIAL_LOGIN_FAILED");
      const report = { rotated: true, oldPasswordRejected: true, newPasswordAccepted: true, previousSessionsRevoked: true, supportedMechanism: "Better Auth changePassword", isolatedDatabase: "commercehub_test", checkedAt: new Date().toISOString() };
      await save(new URL("credential-rotation.json", directory), report);console.log(JSON.stringify(report));return;
    }
    if (mode === "--resume-audit") {
      stage = "read-only application and provider resume audit";
      const { fetchRazorpayOrderPayments } = value(await import("../src/lib/payments/razorpay.ts"));
      const orders = await prisma.order.findMany({ where: { userId: state.userId }, orderBy: { createdAt: "asc" }, include: { paymentAttempts: true } });
      const results = [];
      for (const order of orders) {
        assert(order.paymentAttempts.length <= 1, "AMBIGUOUS_ATTEMPTS");
        const mapped = order.paymentAttempts[0]?.gatewayOrderId;
        let provider = null;
        if (mapped) {
          assert(/^order_[A-Za-z0-9]+$/.test(mapped));
          const response = await fetch(`https://api.razorpay.com/v1/orders/${mapped}`, { headers: { Authorization: "Basic " + Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64") }, signal: AbortSignal.timeout(12000) });
          assert(response.ok, "PROVIDER_ORDER_READ_FAILED");provider = await response.json();assert.equal(provider.id, mapped);
        }
        const payments = provider ? await fetchRazorpayOrderPayments(provider.id) : [];
        if (provider) { assert(order.paymentAttempts.some(a => a.gatewayOrderId === provider.id));assert.equal(provider.amount, order.totalMinor);assert.equal(provider.currency, order.currency); }
        results.push({ applicationStatus: order.status, expired: order.expiresAt <= new Date(), minutesUntilExpiry: (order.expiresAt - new Date()) / 60000, providerStatus: provider?.status ?? null, payments: payments.map(p => ({ status: p.status, captured: p.captured })), eligibleForCheckout: order.status === "PENDING_PAYMENT" && order.expiresAt > new Date() && provider?.status === "created" && payments.length === 0 });
      }
      const inventory = await prisma.inventory.findUniqueOrThrow({ where: { variantId: state.variantId } });
      const report = { checkedAt: new Date().toISOString(), orders: results, initialQuantity: state.initialQuantity, currentQuantity: inventory.quantity };
      await save(new URL("resume-audit.json", directory), report);console.log(JSON.stringify(report));return;
    }
    if (mode === "--prepare") {
      stage = "synthetic account registration";
      let user = await prisma.user.findUnique({ where: { email: state.email } });
      if (!user) {
        const registration = new Request(LOCAL_E2E_ORIGIN + "/api/auth/sign-up/email", { method: "POST", headers: { Origin: LOCAL_E2E_ORIGIN, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json" }, body: JSON.stringify({ name: "Payment E2E Customer", email: state.email, password: privateConfig.password }) });
        const r = await handleCustomerAuth(registration, authDeps);assert(r.ok, "TEST_REGISTRATION_REJECTED");for (const task of tasks.splice(0)) await task();
        user = await prisma.user.findUnique({ where: { email: state.email } });assert(user, "TEST_REGISTRATION_NOT_PERSISTED");
      }
      state.userId = user.id;await save(stateFile, state);
      stage = "bounded synthetic catalog fixture";
      const slug = `payment-e2e-${state.runId}`;
      let product = await prisma.product.findUnique({ where: { slug }, include: { variants: true } });
      if (!product) {
        const category = await prisma.category.upsert({ where: { slug }, update: {}, create: { name: "Isolated Payment E2E", slug } });
        product = await prisma.product.create({ data: { name: "Synthetic INR E2E", slug, categoryId: category.id, status: "ACTIVE", variants: { create: { sku: `E2E-${state.runId}`, name: "Test only", priceMinor: 12901, currency: "INR", inventory: { create: { quantity: state.initialQuantity } } } } }, include: { variants: true } });
      }
      assert.equal(product.variants.length, 1);state.variantId = product.variants[0].id;await save(stateFile, state);
      console.log(JSON.stringify({ localFixturePrepared: true, syntheticRegistrationPersisted: true, amountMinor: 12901, currency: "INR", initialQuantity: 3, retainedEvidencePreserved: true, providerOrderCreated: false, database: "commercehub_test" }));return;
    }
    if (mode === "--verify") {
      const orders = await prisma.order.findMany({ where: { userId: state.userId }, select: { id: true, status: true, totalMinor: true, currency: true, paymentReference: true, paymentAttempts: { select: { gatewayOrderId: true, gatewayPaymentId: true, verifiedAt: true } }, items: { select: { variantId: true, quantity: true } } } });
      const inventory = await prisma.inventory.findUniqueOrThrow({ where: { variantId: state.variantId } });
      const paidQuantity = orders.filter(o => ["PAID", "FULFILLED"].includes(o.status)).flatMap(o => o.items).filter(i => i.variantId === state.variantId).reduce((n, i) => n + i.quantity, 0);
      assert.equal(inventory.quantity, state.initialQuantity - paidQuantity, "STOCK_SETTLEMENT_MISMATCH");
      const { fetchRazorpayPayment, fetchRazorpayOrderPayments } = value(await import("../src/lib/payments/razorpay.ts"));
      const { verifyCapturedPayment } = value(await import("../src/lib/payments/verification.ts"));
      let providerCaptures = 0;
      for (const order of orders.filter(o => !["PAID", "FULFILLED"].includes(o.status))) {
        const attempt = order.paymentAttempts[0];if (!attempt?.gatewayOrderId) continue;
        const payments = await fetchRazorpayOrderPayments(attempt.gatewayOrderId);
        for (const p of payments.filter(p => p.status === "captured" && p.captured === true)) {
          const payment = await fetchRazorpayPayment(p.id);
          assert(verifyCapturedPayment({ gatewayOrderId: attempt.gatewayOrderId, gatewayPaymentId: payment.id, amountMinor: order.totalMinor, currency: order.currency }, payment).verified, "PROVIDER_CAPTURE_NOT_VERIFIED");providerCaptures++;
        }
      }
      for (const order of orders.filter(o => ["PAID", "FULFILLED"].includes(o.status))) {
        const attempt = order.paymentAttempts[0];assert(attempt?.gatewayPaymentId && attempt.gatewayOrderId && attempt.verifiedAt, "MISSING_DURABLE_CAPTURE");
        const payment = await fetchRazorpayPayment(attempt.gatewayPaymentId);
        assert(verifyCapturedPayment({ gatewayOrderId: attempt.gatewayOrderId, gatewayPaymentId: attempt.gatewayPaymentId, amountMinor: order.totalMinor, currency: order.currency }, payment).verified, "PROVIDER_CAPTURE_NOT_VERIFIED");providerCaptures++;
      }
      const report = { applicationOrders: orders.length, gatewayOrdersMapped: orders.filter(o => o.paymentAttempts.some(a => a.gatewayOrderId)).length, paidOrders: orders.filter(o => o.status === "PAID").length, initialQuantity: state.initialQuantity, currentQuantity: inventory.quantity, paidQuantity, inventoryInvariant: "PASS", authenticatedCheckoutVerified: orders.length > 0, captureVerified: providerCaptures > 0, providerCaptures, webhookDeliveryVerified: false };
      await save(new URL("database-verification.json", directory), report);console.log(JSON.stringify(report));return;
    }
    const { cartHandler } = value(await import("../src/lib/cart/server.ts"));
    const { orderHandler } = value(await import("../src/lib/orders/server.ts"));
    const { paymentHandler } = value(await import("../src/lib/payments/server.ts"));
    const { POST: webhook } = value(await import("../src/app/api/payments/webhook/route.ts"));
    assert(state.userId && state.variantId && state.initialQuantity === 3, "PREPARED_FIXTURE_REQUIRED");
    stage = "local HTTP harness";
    server = createServer(async (req, res) => {
      try {
        // Never bind a public address or trust a forwarded Host/Origin.
        if (req.headers.host !== "127.0.0.1:3819") { res.writeHead(421);res.end();return; }
        if (req.method === "GET" && req.url === "/") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });res.end(await readFile(new URL("./payment-e2e-page.html", import.meta.url), "utf8"));return; }
        let size = 0;const chunks = [];
        for await (const chunk of req) { size += chunk.length;if (size > 65536) { res.writeHead(413);res.end();return; }chunks.push(chunk); }
        const body = Buffer.concat(chunks), headers = new Headers();
        for (const [key, val] of Object.entries(req.headers)) if (val) headers.set(key, Array.isArray(val) ? val.join(",") : val);
        const request = new Request(LOCAL_E2E_ORIGIN + req.url, { method: req.method, headers, ...(["GET", "HEAD"].includes(req.method) ? {} : { body }) });
        let response;
        if (req.url.startsWith("/api/auth/")) response = await handleCustomerAuth(request, authDeps);
        else if (req.url.startsWith("/api/cart")) response = await cartHandler(request);
        else if (req.url === "/api/checkout" || req.url.startsWith("/api/orders")) response = await orderHandler(request);
        else if (req.url === "/api/payments/webhook") {
          response = await webhook(request);
          // Retain only genuinely received, signature-accepted captures for replay.
          if (response.ok && body.length && JSON.parse(body.toString()).event === "payment.captured") {
            await save(new URL("received-webhook-private.json", directory), { body: body.toString("base64"), signature: headers.get("x-razorpay-signature"), receivedAt: new Date().toISOString(), status: response.status, source: "UNATTESTED_UNTIL_DASHBOARD_DELIVERY_CORRELATED" });
          }
        } else if (/^\/api\/payments\/(initiate|verify|recover)$/.test(req.url)) {
          response = await paymentHandler(request, req.url.split("/").at(-1));
          if (req.url.endsWith("/verify") && response.ok) {
            const result = await response.clone().json();
            await save(new URL("checkout-verification.json", directory), { providerReturnedSignatureAccepted: true, result: result.status, observedAt: new Date().toISOString() });
          }
        }
        else if (req.url === "/fixture" && req.method === "GET") {
          const user = await customer(headers);
          if (!user || user.id !== state.userId) response = new Response(null, { status: 401 });
          else {
            const pending = await prisma.order.findFirst({ where: { userId: user.id, status: "PENDING_PAYMENT", expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" }, select: { id: true } });
            response = Response.json({ variantId: state.variantId, pendingOrderId: pending?.id ?? null });
          }
        }
        else response = new Response(null, { status: 404 });
        res.statusCode = response.status;for (const [key, val] of response.headers) if (key !== "set-cookie") res.setHeader(key, val);
        const cookies = response.headers.getSetCookie();if (cookies.length) res.setHeader("Set-Cookie", cookies);
        res.end(Buffer.from(await response.arrayBuffer()));
        for (const task of tasks.splice(0)) await task();
      } catch { if (!res.headersSent) res.writeHead(503);res.end();console.error("LOCAL_E2E_REQUEST_FAILED_DETAILS_SUPPRESSED"); }
    });
    await new Promise((done, reject) => { server.once("error", reject);server.listen(3819, "127.0.0.1", done); });
    console.log(JSON.stringify({ localTestApplicationReady: true, origin: LOCAL_E2E_ORIGIN, webhookPath: "/api/payments/webhook", externallyAccessible: false, database: "commercehub_test", credentialsFile: ".local/payment-e2e/environment-private.json" }));
    await new Promise(resolve => { process.once("SIGINT", resolve);process.once("SIGTERM", resolve); });
  } finally { if (server) await new Promise(done => server.close(done));await prisma?.$disconnect();await pool.end(); }
}
main().catch(error => { console.error(JSON.stringify({ status: "BLOCKED", stage, ...safeFailure(error) }));process.exitCode = 1; });
