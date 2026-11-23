import test from "node:test";
import assert from "node:assert/strict";
import { paymentE2eEnvironment, assertE2eFetch, assertE2eSocket, LOCAL_E2E_ORIGIN } from "./payment-e2e-policy.mjs";
const keys = { RAZORPAY_KEY_ID: "rzp_test_synthetic", RAZORPAY_KEY_SECRET: "synthetic-only" };
const config = { authSecret: "synthetic-separate-auth", webhookSecret: "synthetic-separate-webhook" };
test("test launcher rejects public processes and live keys before any child or network", () => {
  assert.throws(() => paymentE2eEnvironment({ VERCEL: "1" }, keys, config));
  assert.throws(() => paymentE2eEnvironment({ NODE_ENV: "production" }, keys, config));
  assert.throws(() => paymentE2eEnvironment({}, { ...keys, RAZORPAY_KEY_ID: "rzp_live_forbidden" }, config));
});
test("test process removes inherited production credentials and selects only isolated settings", () => {
  const env = paymentE2eEnvironment({ PATH: "test-path", DATABASE_URL: "forbidden", PGHOST: "forbidden", SMTP_PASSWORD: "forbidden", BETTER_AUTH_SECRET: "forbidden", COMMERCEHUB_SCHEMA_DATABASE_URL: "forbidden", NODE_TLS_REJECT_UNAUTHORIZED: "0" }, keys, config);
  assert.equal(env.PATH, "test-path");assert.equal(env.DATABASE_URL, undefined);assert.equal(env.PGHOST, undefined);assert.equal(env.SMTP_PASSWORD, undefined);
  assert.equal(env.COMMERCEHUB_SCHEMA_DATABASE_URL, undefined);assert.equal(env.NODE_TLS_REJECT_UNAUTHORIZED, undefined);
  assert.equal(env.BETTER_AUTH_SECRET, config.authSecret);assert.equal(env.BETTER_AUTH_URL, LOCAL_E2E_ORIGIN);
  assert.equal(env.EMAIL_TRANSPORT, "file");assert.equal(env.NODE_ENV, "development");
});
test("HTTP guard denies public app, arbitrary host and capture/refund/provider mutation endpoints", () => {
  assertE2eFetch(LOCAL_E2E_ORIGIN + "/api/payments/verify", "POST");
  assertE2eFetch("https://api.razorpay.com/v1/orders", "POST");
  assertE2eFetch("https://api.razorpay.com/v1/orders/order_Test1/payments");
  for (const [url, method] of [["https://commercehub-aman.vercel.app/api/checkout", "POST"], ["https://evil.example/v1/orders", "POST"], ["https://api.razorpay.com/v1/payments/pay_Test/capture", "POST"], ["https://api.razorpay.com/v1/payments/pay_Test/refund", "POST"], ["http://api.razorpay.com/v1/orders", "GET"]]) assert.throws(() => assertE2eFetch(url, method));
});
test("socket guard refuses production hosts, alternate ports and local sockets", () => {
  const host = "ep-approved-test.example.neon.tech";
  assertE2eSocket({ host, port: 5432 }, host);assertE2eSocket({ host: "api.razorpay.com", port: 443 }, host);
  for (const options of [{ host: "ep-production.neon.tech", port: 5432 }, { host, port: 443 }, { host: "smtp.gmail.com", port: 465 }, { path: "unreviewed.sock" }, { host: "127.0.0.1", port: 5432 }]) assert.throws(() => assertE2eSocket(options, host));
});
