import test from "node:test";
import assert from "node:assert/strict";
import { assertCatalog, seedProducts, rupeesToPaise, INITIAL_QUANTITY } from "./catalog";
import { SeedSafetyError, validateDevelopmentTarget } from "./dev-database";

test("INR amounts become exact integer paise, including decimal edge cases", () => {
  for (const [price, paise] of [[0, 0], [129, 12900], [159, 15900], [1.01, 101], [0.29, 29], [21474836.47, 2147483647]]) {
    assert.equal(rupeesToPaise(price), paise);
  }
  for (const price of [-1, 1.001, NaN, Infinity, 21474836.48]) {
    assert.throws(() => rupeesToPaise(price));
  }
});

test("seed catalog has eight unique products and explicitly preserves INR", () => {
  assertCatalog();
  assert(seedProducts.every((product) => product.currency === "INR"));
  assert.equal(seedProducts.find((product) => product.sku === "CH-INR-V1-AUDIO-01-DEFAULT")?.priceMinor, 299900);
  assert.equal(seedProducts.find((product) => product.sku === "CH-INR-V1-STYLE-01-DEFAULT")?.compareAtPriceMinor, 449900);
  assert(seedProducts.every(product => product.slug.endsWith("-inr-v1") && product.sku.startsWith("CH-INR-V1-")));
  assert.equal(INITIAL_QUANTITY, 0, "Do not duplicate legacy sellable inventory");
  assert.equal(rupeesToPaise("1299.01"), 129901);
  assert.equal(rupeesToPaise("0.01"), 1);
});

test("only an exact commercehub_dev PostgreSQL URL in development is accepted", () => {
  const allowed = "postgresql://placeholder:placeholder@localhost:5432/commercehub_dev?schema=public";
  assert.equal(validateDevelopmentTarget(allowed, "development"), allowed);
  assert.equal(validateDevelopmentTarget(allowed, undefined), allowed);
  for (const value of [undefined, "", "invalid", "postgresql://<USER>:<PASSWORD>@localhost/commercehub_dev",
    "postgresql://localhost/commercehub", "postgresql://localhost/commercehub_dev_copy",
    "postgresql://localhost/commercehub_dev/other", "https://localhost/commercehub_dev",
    "postgresql://localhost/%notvalid"]) {
    assert.throws(() => validateDevelopmentTarget(value, "development"), SeedSafetyError);
  }
  assert.throws(() => validateDevelopmentTarget(allowed, "production"), SeedSafetyError);
  assert.throws(() => validateDevelopmentTarget(allowed, "test"), SeedSafetyError);
});
