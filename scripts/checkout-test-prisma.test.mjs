// Keep plain Node test discovery compatible with the generated TypeScript client.
// Only this child gets tsx and the React server condition; no shell env changes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isolatedTestEnvironment } from "./checkout-test-runtime.mjs";

test("Prisma lifecycle cases run offline under tsx and react-server", () => {
  const env = isolatedTestEnvironment(process.env);
  // Node sets this in test workers. Inheriting it makes the nested --test
  // invocation skip its files while returning success.
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, [
    "--import", "tsx", "--test", "--test-concurrency=1", "--test-reporter=tap",
    fileURLToPath(new URL("./checkout-test-prisma-cases.mjs", import.meta.url)),
  ], { env, encoding: "utf8", windowsHide: true });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  assert.equal(result.error, undefined, "Unable to start offline Prisma tests");
  assert.equal(result.status, 0, "Offline Prisma cases failed (see child output)");
  assert.match(result.stdout, /# tests [1-9]\d*\r?\n/, "Child must execute lifecycle tests, not silently skip them");
});
