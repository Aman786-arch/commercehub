import test from "node:test";
import assert from "node:assert/strict";
import { assertLiveCheckoutEnvironment, assertVercelEnvironment, liveCheckoutEnabled, livePurchasingEnabled, assertStorefrontEnvironment } from "../deployment-policy";
import { paymentsEnabled, paymentInitiationEnabled } from "./feature";
import { paymentCredentials } from "./configuration";
import { readyCheckout } from "./checkout-contract";
import { createRazorpayOrder } from "./razorpay";
import { POST } from "../../app/api/payments/webhook/route";
import { installTestNetworkGuard } from "../../../scripts/checkout-test-runtime.mjs";

// Synthetic fixtures only. Any unmocked provider/database socket is prohibited.
installTestNetworkGuard("offline.invalid");
const profile = (): NodeJS.ProcessEnv => ({ NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production", COMMERCEHUB_CHECKOUT_MODE: "razorpay-live-v1",
  COMMERCEHUB_PAYMENTS_ENABLED: "true", NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "true", COMMERCEHUB_CATALOG_APPROVAL: "inr-portfolio-v1",
  DATABASE_URL: "postgresql://commercehub_app_runtime:synthetic-private@ep-offline-production.c-3.ap-southeast-1.aws.neon.tech/commercehub_production?sslmode=verify-full",
  COMMERCEHUB_PRODUCTION_DATABASE_HOST: "ep-offline-production.c-3.ap-southeast-1.aws.neon.tech", BETTER_AUTH_URL: "https://commercehub-aman.vercel.app",
  RAZORPAY_KEY_ID: "rzp_live_offlinefixture", RAZORPAY_KEY_SECRET: "synthetic-private-key-".repeat(2), RAZORPAY_WEBHOOK_SECRET: "synthetic-webhook-only-".repeat(2) });
const relevant = (key: string) => /^(?:NODE_ENV$|VERCEL|DATABASE|PG|COMMERCEHUB|RAZORPAY|DEMO|NEXT_PUBLIC|DIRECT_URL|PRISMA_DATABASE_URL|BETTER_AUTH)/.test(key);
async function withProfile(env: NodeJS.ProcessEnv, run: () => Promise<void>) {
  const before = { ...process.env };
  for (const k of Object.keys(process.env)) if (relevant(k)) delete process.env[k];
  Object.assign(process.env, env);
  try { await run(); } finally { for (const k of Object.keys(process.env)) if (relevant(k)) delete process.env[k]; for (const [k,v] of Object.entries(before)) if (relevant(k)) process.env[k] = v; }
}
test("live configuration requires explicit mode, both switches and isolated complete credentials", () => {
  assert(liveCheckoutEnabled(profile())); assert.equal(paymentCredentials(profile()).mode, "live");
  for (const field of ["COMMERCEHUB_CHECKOUT_MODE", "COMMERCEHUB_PAYMENTS_ENABLED", "NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"]) {
    const env = profile(); delete env[field]; assert.equal(liveCheckoutEnabled(env), false, field);
    assert.throws(() => paymentCredentials(env), /PAYMENT_CONFIGURATION_UNAVAILABLE/);
  }
});
test("live profile rejects test keys, previews, demo credentials, public secrets and noncanonical targets", () => {
  for (const patch of [{ RAZORPAY_KEY_ID: "rzp_test_offlinefixture" }, { VERCEL_ENV: "preview" }, { VERCEL: "0" }, { DEMO_SERVICE_SHARED_SECRET: "synthetic" }, { NEXT_PUBLIC_RAZORPAY_KEY_SECRET: "synthetic" }, { BETTER_AUTH_URL: "https://unapproved.example" }, { COMMERCEHUB_CHECKOUT_MODE: "live" }, { RAZORPAY_WEBHOOK_SECRET: profile().RAZORPAY_KEY_SECRET }, { DATABASE_URL: profile().DATABASE_URL!.replace("commercehub_production?", "commercehub_demo?") }, { DATABASE_URL: profile().DATABASE_URL!.replace("verify-full", "require") }]) {
    const env = { ...profile(), ...patch }; assert.equal(liveCheckoutEnabled(env), false); assert.throws(() => assertLiveCheckoutEnvironment(env));
  }
  assert.throws(() => assertVercelEnvironment({ ...profile(), AUTH_TRUSTED_IP_HEADER: "unreviewed" }));
});
test("disabled production cannot start a provider call or process a webhook", async () => {
  await withProfile({ ...profile(), COMMERCEHUB_CHECKOUT_MODE: undefined, COMMERCEHUB_PAYMENTS_ENABLED: "false", NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "false", RAZORPAY_KEY_ID: undefined, RAZORPAY_KEY_SECRET: undefined, RAZORPAY_WEBHOOK_SECRET: undefined }, async () => {
    await assert.rejects(() => createRazorpayOrder(12901, "INR", "11111111-1111-4111-8111-111111111111"), /configuration unavailable/);
    const response = await POST(new Request("https://commercehub-aman.vercel.app/api/payments/webhook", { method: "POST", body: "{}" }));
    assert.equal(response.status, 503);
  });
});
test("live-capable order adapter sends exact server paise with no conversion or demo credential fallback", async () => {
  await withProfile(profile(), async () => {
    const previous = globalThis.fetch; let requests = 0;
    globalThis.fetch = async (url, init) => {
      requests++; assert.equal(url, "https://api.razorpay.com/v1/orders");
      assert.deepEqual(JSON.parse(String(init?.body)), { amount: 12901, currency: "INR", receipt: "11111111-1111-4111-8111-111111111111" });
      assert.equal(new Headers(init?.headers).get("authorization"), "Basic " + Buffer.from(profile().RAZORPAY_KEY_ID + ":" + profile().RAZORPAY_KEY_SECRET).toString("base64"));
      return Response.json({ id: "order_offline", amount: 12901, currency: "INR", status: "created" });
    };
    try { assert.equal((await createRazorpayOrder(12901, "INR", "11111111-1111-4111-8111-111111111111")).amount, 12901); await assert.rejects(() => createRazorpayOrder(12901, "USD", "11111111-1111-4111-8111-111111111111")); assert.equal(requests, 1); } finally { globalThis.fetch = previous; }
  });
});
test("checkout browser contract rejects mode substitution, forged provider IDs and noninteger or USD amounts", () => {
  const ready = { status: "READY", mode: "live", gatewayOrderId: "order_offline", amountMinor: 12901, currency: "INR", keyId: "rzp_live_offlinefixture" };
  assert(readyCheckout(ready, "live")); assert(!readyCheckout(ready, "test"));
  for (const patch of [{ mode: "test" }, { keyId: "rzp_test_offlinefixture" }, { currency: "USD" }, { amountMinor: 129.01 }, { amountMinor: 2_147_483_648 }, { gatewayOrderId: "forged" }]) assert(!readyCheckout({ ...ready, ...patch }, "live"));
});
test("purchase pause preserves settlement and recovery configuration for in-flight payments", async () => {
  const env = { ...profile(), COMMERCEHUB_CHECKOUT_PAUSED: "true" };
  assert.equal(liveCheckoutEnabled(env), true); assert.equal(livePurchasingEnabled(env), false);
  await withProfile(env, async () => { assert.equal(paymentsEnabled(), true); assert.equal(paymentInitiationEnabled(), false); assert.equal(paymentCredentials().mode, "live"); });
});
test("staged live credentials preserve portfolio restrictions and cannot initiate or settle payments", async () => {
  const env = { ...profile(), COMMERCEHUB_CHECKOUT_MODE: "razorpay-live-staged-v1", COMMERCEHUB_PAYMENTS_ENABLED: "false", NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "false" };
  assertStorefrontEnvironment(env); assertVercelEnvironment(env);
  assert.equal(liveCheckoutEnabled(env), false); assert.equal(livePurchasingEnabled(env), false);
  await withProfile(env, async () => {
    assert.equal(paymentsEnabled(), false); assert.equal(paymentInitiationEnabled(), false);
    assert.throws(() => paymentCredentials(), /PAYMENT_CONFIGURATION_UNAVAILABLE/);
    assert.equal((await POST(new Request("https://commercehub-aman.vercel.app/api/payments/webhook", { method: "POST", body: "{}" }))).status, 503);
  });
  for (const patch of [{ COMMERCEHUB_PAYMENTS_ENABLED: "true" }, { NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "true" }, { RAZORPAY_KEY_ID: "rzp_test_OFFLINE" }, { RAZORPAY_KEY_SECRET: undefined }, { DEMO_SERVICE_SHARED_SECRET: "OFFLINE" }, { NEXT_PUBLIC_RAZORPAY_KEY_ID: "OFFLINE" }]) assert.throws(() => assertStorefrontEnvironment({ ...env, ...patch }));
  const empty: NodeJS.ProcessEnv = { ...env }; delete empty.RAZORPAY_KEY_ID; delete empty.RAZORPAY_KEY_SECRET; delete empty.RAZORPAY_WEBHOOK_SECRET;
  assertStorefrontEnvironment(empty);
});
