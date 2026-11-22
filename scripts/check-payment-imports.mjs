import assert from "node:assert/strict";
import { isolatedTestEnvironment } from "./checkout-test-runtime.mjs";

// No database client or pool is constructed by this offline diagnostic.
const environment = isolatedTestEnvironment(process.env);
for (const key of Object.keys(process.env)) if (!(key in environment)) delete process.env[key];
process.env.COMMERCEHUB_PAYMENTS_ENABLED = "false";
process.env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED = "false";
const stop = new Error("OFFLINE_CLIENT_REACHED");
const client = {
  $transaction: async () => { throw stop; },
  paymentAttempt: { updateMany: async () => { throw stop; } },
};
assert.equal(globalThis.commerceHubPrisma, undefined);
globalThis.commerceHubPrisma = client;


const modules = [
  ["Order Prisma Store", "../src/lib/orders/prisma-store.ts"],
  ["Payment Settlement", "../src/lib/payments/prisma-settlement.ts"],
  ["Payment Prisma Store", "../src/lib/payments/prisma-store.ts"],
];

for (const [name, path] of modules) {
  try {
    await import(path);
    console.log(`PASS: ${name}`);
  } catch (error) {
    process.exitCode = 1;
    console.log(`FAIL: ${name}`);

    const message = String(error?.message ?? "");
    const stack = String(error?.stack ?? "");
    const details = `${message}\n${stack}`;

    console.log("Error type:", error?.constructor?.name ?? "Unknown");
    console.log("Error code:", error?.code ?? "NONE");

    if (/cannot import from a Client Component module/i.test(details)) {
      console.log("CAUSE: Next.js server-only guard");
    } else if (/server-only/i.test(details)) {
      console.log("CAUSE: server-only dependency");
    } else if (/PrismaClient|@prisma\/client|generated\/prisma/i.test(details)) {
      console.log("CAUSE: Prisma client initialization");
    } else if (/DATABASE_URL|environment variable|connection string/i.test(details)) {
      console.log("CAUSE: Missing environment configuration");
    } else if (/Cannot find module|Cannot find package|ERR_MODULE_NOT_FOUND/i.test(details)) {
      console.log("CAUSE: Module resolution");
    } else {
      console.log("CAUSE: Unknown");
    }

    // No raw stack, message, URL or credentials are printed.
  }
}


try {
  const moduleValue = module => module.default ?? module;
  const { getPrisma } = moduleValue(await import("../src/lib/prisma.ts"));
  assert.equal(getPrisma(), client);
  const { prismaOrderStore } = moduleValue(await import("../src/lib/orders/prisma-store.ts"));
  const { prismaPaymentStore } = moduleValue(await import("../src/lib/payments/prisma-store.ts"));
  const { recordVerifiedCapture, recordCaptureForReconciliation } = moduleValue(await import("../src/lib/payments/prisma-settlement.ts"));
  const capture = { commerceOrderId: "11111111-1111-4111-8111-111111111111", gatewayOrderId: "order_offline", gatewayPaymentId: "pay_offline", amountMinor: 12900, currency: "INR" };
  for (const invoke of [
    () => prismaOrderStore.run(capture.commerceOrderId, async () => {}),
    () => prismaOrderStore.history(capture.commerceOrderId),
    () => prismaPaymentStore.reserve(capture.commerceOrderId, capture.commerceOrderId),
    () => prismaPaymentStore.markReady(capture.commerceOrderId, capture.gatewayOrderId),
    () => recordVerifiedCapture(capture),
    () => recordCaptureForReconciliation(capture),
  ]) await assert.rejects(invoke, error => error === stop);
  console.log("PASS: every order/payment store entry point reaches only the injected client (offline; no SQL).");
} catch {
  process.exitCode = 1;
  console.error("FAIL: isolated client routing (private details suppressed).");
} finally { delete globalThis.commerceHubPrisma; }
