// Local operator convenience only. Never a Vercel build hook or secret exporter.
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import { assertVercelEnvironment, DeploymentConfigurationError } from "../src/lib/deployment-policy";
import { authEnvironment } from "../src/lib/auth/policy";
import { createVerificationEmailTransport } from "../src/lib/auth/email";
import { reviewedTestMigrations } from "./checkout-test-config.mjs";

export const smtpKeys = ["EMAIL_TRANSPORT", "EMAIL_FROM", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD"] as const;
export const runtimeKeys = ["DATABASE_URL", "COMMERCEHUB_PRODUCTION_DATABASE_HOST", "COMMERCEHUB_CATALOG_APPROVAL", "COMMERCEHUB_PAYMENTS_ENABLED", "NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", ...smtpKeys] as const;

export function excludedOperatorVariables(operator: NodeJS.ProcessEnv) {
  return Object.keys(operator).filter(key => /^(?:PG|COMMERCEHUB_SCHEMA_|COMMERCEHUB_TEST_|(?:NEXT_PUBLIC_)?RAZORPAY_|DIRECT_URL$|PRISMA_DATABASE_URL$|AUTH_TRUSTED_IP_HEADER$|NODE_OPTIONS$|NODE_TLS_REJECT_UNAUTHORIZED$)/i.test(key)).sort();
}

export function prepareRuntimeEnvironment(operator: NodeJS.ProcessEnv, local: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production" };
  // Pass only OS process-launch settings and the intended Production variables.
  // No schema-owner/test/gateway credentials, PG overrides or NODE_OPTIONS.
  for (const [key, value] of Object.entries(operator)) {
    if (/^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMFILES(?:\(X86\))?|PROCESSOR_ARCHITECTURE|HOMEDRIVE|HOMEPATH)$/i.test(key)) env[key] = value;
  }
  for (const key of runtimeKeys) if (operator[key] !== undefined) env[key] = operator[key];
  // This is deliberately the only fallback to the developer dotenv file.
  for (const key of smtpKeys) if (env[key] === undefined && local[key] !== undefined) env[key] = local[key];
  // These are the already-approved portfolio settings; explicit invalid operator
  // values still fail the unchanged production policy below.
  env.COMMERCEHUB_PAYMENTS_ENABLED ??= "false";
  env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED ??= "false";
  env.COMMERCEHUB_CATALOG_APPROVAL ??= "inr-portfolio-v1";
  return env;
}

export async function inspectRuntimeConfiguration(env: NodeJS.ProcessEnv) {
  const missing = runtimeKeys.filter(key => !env[key]);
  const checks: Record<string, "PASS" | "BLOCKED"> = {};
  const failedChecks: Record<string, string> = {};
  const check = async (name: string, run: () => unknown) => {
    try { await run(); checks[name] = "PASS"; } catch (error) {
      checks[name] = "BLOCKED";
      // Do not serialize error.message, stack, cause or driver/provider objects.
      failedChecks[name] = error instanceof DeploymentConfigurationError ? error.check
        : error instanceof URIError ? "database URL encoding"
        : "configuration validation failed (details suppressed)";
    }
  };
  await check("production_environment_and_runtime_target", () => assertVercelEnvironment(env));
  await check("production_authentication", () => authEnvironment(env));
  await check("smtp_configuration_only", () => createVerificationEmailTransport(env, "unused", () => ({
    sendMail: async () => { throw new Error("Configuration inspection never sends email"); },
  })));
  await check("five_reviewed_migration_fingerprints", () => reviewedTestMigrations());
  return { ready: !missing.length && Object.values(checks).every(value => value === "PASS"), missing, checks, failedChecks,
    databaseConnected: false, emailSent: false };
}

async function main() {
  const mode = process.argv[2] ?? "--inspect";
  if (process.argv.length > 3 || !["--inspect", "--check-config", "--preflight-runtime"].includes(mode)) {
    throw new Error("Only inspection and existing read-only readiness modes are supported");
  }
  let local: Record<string, string | undefined> = {};
  try { local = parseEnv(await readFile(new URL("../.env.local", import.meta.url), "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const env = prepareRuntimeEnvironment(process.env, local);
  const report = await inspectRuntimeConfiguration(env);
  console.log(JSON.stringify({ ...report, excludedOperatorVariables: excludedOperatorVariables(process.env) }, null, 2));
  if (!report.ready) { process.exitCode = 1; return; }
  if (mode === "--inspect") return;
  // Reuse the authoritative CLI, including its auth, SMTP, TLS/identity and
  // privilege checks. No alternate preflight or weaker database path exists.
  process.exitCode = await new Promise<number>((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./production-readiness.ts", import.meta.url)), mode], {
      env, windowsHide: true, stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", code => resolve(code ?? 1));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(() => {
  console.error("FAIL: runtime preparation stopped; private details suppressed. No provisioning or deployment performed.");
  process.exitCode = 1;
});
