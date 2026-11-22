// NODE_OPTIONS belongs only to this child test invocation, never the shell/app.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isolatedTestEnvironment } from "./checkout-test-runtime.mjs";

assert.equal(process.argv.length, 3);
assert(["--run", "--continue"].includes(process.argv[2]));
const env = isolatedTestEnvironment(process.env);
const result = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./test-orders-postgres.mjs", import.meta.url)), process.argv[2]], {
  stdio: "inherit",
  windowsHide: true,
  env,
});
process.exitCode = result.status ?? 1;
