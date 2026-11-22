// Scoped loader: no application environment files or persistent NODE_OPTIONS.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isolatedTestEnvironment } from "./checkout-test-runtime.mjs";

const mode = process.argv[2] ?? "--check-config";
if (process.env.VERCEL === "1" || process.env.NODE_ENV === "production") {
  console.error("Isolated demo provisioning is forbidden in production or Vercel.");
  process.exitCode = 1;
} else if (process.argv.length > 3 || !["--check-config", "--preflight", "--provision"].includes(mode)) {
  console.error("Use --check-config, --preflight (read-only), or --provision.");
  process.exitCode = 1;
} else {
  const result = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./provision-inr-demo-runner.mjs", import.meta.url)), mode], {
    env: isolatedTestEnvironment(process.env), stdio: "inherit", windowsHide: true,
  });
  process.exitCode = result.status ?? 1;
}
