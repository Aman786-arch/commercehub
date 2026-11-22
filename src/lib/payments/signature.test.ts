
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import {
  verifyCheckoutSignature,
  verifyWebhookSignature,
} from "./signature";

const secret = "FAKE_TEST_SECRET_NOT_A_REAL_CREDENTIAL";
const orderId = "order_test123";
const paymentId = "pay_test456";

test("accepts a correctly signed checkout response", () => {
  const signature = createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  assert.equal(
    verifyCheckoutSignature(
      orderId,
      paymentId,
      signature,
      secret
    ),
    true
  );
});

test("rejects tampered payment and order IDs", () => {
  const signature = createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  assert.equal(
    verifyCheckoutSignature(
      orderId,
      "pay_tampered",
      signature,
      secret
    ),
    false
  );

  assert.equal(
    verifyCheckoutSignature(
      "order_tampered",
      paymentId,
      signature,
      secret
    ),
    false
  );
});

test("rejects invalid checkout signatures", () => {
  assert.equal(
    verifyCheckoutSignature(
      orderId,
      paymentId,
      "invalid",
      secret
    ),
    false
  );
});

test("accepts a correctly signed raw webhook body", () => {
  const body = Buffer.from(
    '{"event":"payment.captured","payload":{}}'
  );

  const signature = createHmac("sha256", secret)
    .update(body)
    .digest("hex");

  assert.equal(
    verifyWebhookSignature(body, signature, secret),
    true
  );
});

test("rejects a modified webhook body", () => {
  const body = Buffer.from('{"event":"payment.captured"}');

  const signature = createHmac("sha256", secret)
    .update(body)
    .digest("hex");

  assert.equal(
    verifyWebhookSignature(
      Buffer.from('{"event":"payment.failed"}'),
      signature,
      secret
    ),
    false
  );
});

test("rejects malformed webhook signatures", () => {
  assert.equal(
    verifyWebhookSignature(
      Buffer.from("{}"),
      "wrong-signature",
      secret
    ),
    false
  );
});
