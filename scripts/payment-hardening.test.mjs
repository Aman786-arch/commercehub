import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isolatedTestEnvironment } from "./checkout-test-runtime.mjs";
test("server payment hardening runs offline with synthetic dependencies", () => {
  const env = isolatedTestEnvironment(process.env); delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--test", "--test-reporter=tap", fileURLToPath(new URL("./payment-hardening-cases.mjs", import.meta.url))], { env, encoding: "utf8", windowsHide: true });
  process.stdout.write(result.stdout ?? ""); process.stderr.write(result.stderr ?? "");
  assert.equal(result.status, 0); assert.match(result.stdout, /# tests [1-9]\d*\r?\n/);
});
