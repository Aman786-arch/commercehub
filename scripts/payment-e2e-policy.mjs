import assert from "node:assert/strict";
import net from "node:net";
import { syncBuiltinESMExports } from "node:module";

export const LOCAL_E2E_ORIGIN = "http://127.0.0.1:3819";
export function paymentE2eEnvironment(source, keys, privateConfig) {
  assert(source.NODE_ENV !== "production" && source.VERCEL !== "1", "E2E_PUBLIC_PROCESS_REJECTED");
  assert(keys.RAZORPAY_KEY_ID?.startsWith("rzp_test_") && keys.RAZORPAY_KEY_SECRET, "TEST_KEYS_REQUIRED");
  const env = { ...source };
  for (const key of Object.keys(env)) {
    if (/^(?:PG|DATABASE_URL$|DIRECT_URL$|PRISMA_DATABASE_URL$|VERCEL|COMMERCEHUB_|NEXT_PUBLIC_|RAZORPAY_|BETTER_AUTH_|EMAIL_|SMTP_|AUTH_TRUSTED_IP_HEADER$|NODE_OPTIONS$|NODE_TLS_REJECT_UNAUTHORIZED$|NODE_TEST_CONTEXT$)/i.test(key)) delete env[key];
  }
  return { ...env, NODE_ENV: "development", NODE_OPTIONS: "--conditions=react-server",
    BETTER_AUTH_URL: LOCAL_E2E_ORIGIN, BETTER_AUTH_SECRET: privateConfig.authSecret,
    EMAIL_TRANSPORT: "file", EMAIL_FROM: "payment-e2e@example.invalid",
    RAZORPAY_KEY_ID: keys.RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET: keys.RAZORPAY_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: privateConfig.webhookSecret,
    COMMERCEHUB_PAYMENTS_ENABLED: "true", NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "true" };
}

export function assertE2eSocket(options, databaseHost) {
  assert(!options.path, "E2E_SOCKET_PATH_REJECTED");
  const host = options.host ?? options.hostname;
  const port = String(options.port);
  assert((host === databaseHost && port === "5432") ||
    (host === "api.razorpay.com" && port === "443") ||
    (host === "127.0.0.1" && port === "3819"), "E2E_SOCKET_DESTINATION_REJECTED");
}

export function assertE2eFetch(url, method = "GET") {
  const u = new URL(url);
  assert(!u.username && !u.password && !u.hash, "E2E_URL_REJECTED");
  if (u.origin === LOCAL_E2E_ORIGIN) return;
  assert(u.protocol === "https:" && u.hostname === "api.razorpay.com" && !u.port, "E2E_HTTP_DESTINATION_REJECTED");
  assert(method === "GET" || (method === "POST" && u.pathname === "/v1/orders"), "E2E_PROVIDER_MUTATION_REJECTED");
  assert(/^\/v1\/(?:orders(?:\/order_[A-Za-z0-9]+(?:\/payments)?)?|payments\/pay_[A-Za-z0-9]+)$/.test(u.pathname), "E2E_PROVIDER_PATH_REJECTED");
}

export function installPaymentE2eNetworkGuard(databaseHost) {
  const original = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const values = Array.isArray(args[0]) ? args[0] : args;
    const first = values[0];
    const options = first && typeof first === "object" ? first : { port: first, host: values[1] };
    assertE2eSocket(options, databaseHost);
    return Reflect.apply(original, this, args);
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    assertE2eFetch(typeof input === "string" || input instanceof URL ? input : input.url, init?.method ?? input?.method ?? "GET");
    return originalFetch(input, { ...init, redirect: "error" });
  };
  syncBuiltinESMExports();
}
