import test from "node:test";
import assert from "node:assert/strict";
import { relayWebhook } from "./payment-e2e-webhook-relay.mjs";
test("relay exposes no authentication, fixtures or other routes", async () => {
  for (const path of ["/", "/api/auth/sign-in/email", "/fixture", "/api/payments/webhook?redirect=bad"]) {
    assert.equal((await relayWebhook(new Request("http://127.0.0.1:3820" + path))).status, 404);
  }
  assert.equal((await relayWebhook(new Request("http://127.0.0.1:3820/api/payments/webhook"))).status, 405);
});
test("relay bounds unauthenticated input and preserves raw bytes; this is not provider-delivery evidence", async () => {
  const url = "http://127.0.0.1:3820/api/payments/webhook";
  assert.equal((await relayWebhook(new Request(url, { method: "POST", body: "{}" }))).status, 401);
  const body = Buffer.from('{ "spacing" : "preserve" }\n');
  let forwarded = false;
  const r = await relayWebhook(new Request(url, { method: "POST", headers: { "x-razorpay-signature": "0".repeat(64) }, body }), async (destination, init) => {
    assert.equal(destination, "http://127.0.0.1:3819/api/payments/webhook");assert.deepEqual(init.body, body);assert.equal(init.redirect, "error");forwarded = true;
    return new Response(null, { status: 401 }); // Synthetic signature remains rejected.
  });
  assert(forwarded);assert.equal(r.status, 401);
});
