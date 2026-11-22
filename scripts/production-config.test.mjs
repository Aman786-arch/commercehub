import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { isolatedTestEnvironment } from "./checkout-test-runtime.mjs";

test("production readiness CLI validates synthetic configuration offline and sanitizes failures", () => {
  const env = { ...isolatedTestEnvironment(process.env), NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production",
    DATABASE_URL: "postgresql://commercehub_app_runtime:synthetic-private@ep-offline-production.c-3.ap-southeast-1.aws.neon.tech/commercehub_production?sslmode=verify-full",
    COMMERCEHUB_PRODUCTION_DATABASE_HOST: "ep-offline-production.c-3.ap-southeast-1.aws.neon.tech",
    COMMERCEHUB_CATALOG_APPROVAL: "inr-portfolio-v1", BETTER_AUTH_SECRET: "synthetic-random-configuration-secret-12345678",
    BETTER_AUTH_URL: "https://portfolio.example.test", EMAIL_TRANSPORT: "smtp", EMAIL_FROM: "portfolio@example.test",
    SMTP_HOST: "smtp.example.test", SMTP_PORT: "587", SMTP_USER: "synthetic-user", SMTP_PASSWORD: "synthetic-private",
  };
  delete env.NODE_TEST_CONTEXT;
  delete env.AUTH_TRUSTED_IP_HEADER;
  for (const key of Object.keys(env)) if (/^COMMERCEHUB_TEST_|^COMMERCEHUB_SCHEMA_/.test(key)) delete env[key];
  const run = patch => spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./production-readiness.ts", import.meta.url)), "--check-config"], {
    env: { ...env, ...patch }, encoding: "utf8", windowsHide: true, timeout: 60000,
  });
  const good = run({});
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /No connection made/);
  const bad = run({ COMMERCEHUB_CATALOG_APPROVAL: "unapproved" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /private.*details suppressed/);
  assert(!`${good.stdout}${good.stderr}${bad.stdout}${bad.stderr}`.includes("synthetic-private"));
});

test("Vercel build configuration requires both false flags and the confirmed canonical origin without revealing Secrets", () => {
  const env = { ...isolatedTestEnvironment(process.env), NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production",
    DATABASE_URL: "postgresql://commercehub_app_runtime:synthetic-private@ep-offline-production.c-3.ap-southeast-1.aws.neon.tech/commercehub_production?sslmode=verify-full",
    COMMERCEHUB_PRODUCTION_DATABASE_HOST: "ep-offline-production.c-3.ap-southeast-1.aws.neon.tech", COMMERCEHUB_CATALOG_APPROVAL: "inr-portfolio-v1",
    BETTER_AUTH_SECRET: "synthetic-preserved-auth-secret-1234567890", BETTER_AUTH_URL: "https://commercehub-aman.vercel.app",
    EMAIL_TRANSPORT: "smtp", EMAIL_FROM: "portfolio@example.test", SMTP_HOST: "smtp.example.test", SMTP_PORT: "587", SMTP_USER: "synthetic-user", SMTP_PASSWORD: "synthetic-private",
  };
  delete env.NODE_TEST_CONTEXT;
  delete env.AUTH_TRUSTED_IP_HEADER;
  for (const key of Object.keys(env)) if (/^COMMERCEHUB_TEST_|^COMMERCEHUB_SCHEMA_/.test(key)) delete env[key];
  const code = "import('./next.config.ts').then(()=>console.log('PASS: production configuration')).catch(error=>{console.error(error.check === 'canonical production origin' ? 'BLOCKED: canonical production origin' : 'BLOCKED: production configuration');process.exitCode=1})";
  const run = patch => spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { env: { ...env, ...patch }, encoding: "utf8", windowsHide: true, timeout: 60000 });
  const good = run({});
  assert.equal(good.status, 0, good.stderr);
  for (const patch of [{ COMMERCEHUB_PAYMENTS_ENABLED: "true" }, { NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "true" }, { BETTER_AUTH_URL: "https://wrong-origin.example.test" }, { BETTER_AUTH_URL: "https://commercehub-ashen.vercel.app" }, { VERCEL_ENV: "preview" }]) {
    const result = run(patch);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /BLOCKED:/);
    assert(!`${result.stdout}${result.stderr}`.includes("synthetic-private"));
    assert(!`${result.stdout}${result.stderr}`.includes(env.BETTER_AUTH_SECRET));
  }
  assert.match(run({ BETTER_AUTH_URL: "https://wrong-origin.example.test" }).stderr, /canonical production origin/);
});
