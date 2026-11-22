import assert from "node:assert/strict";
import test from "node:test";
import { excludedOperatorVariables, inspectRuntimeConfiguration, prepareRuntimeEnvironment } from "./production-runtime-check";

const host = "ep-offline-production.c-3.ap-southeast-1.aws.neon.tech";
const operator: NodeJS.ProcessEnv = {
  NODE_ENV: "development",
  DATABASE_URL: `postgresql://commercehub_app_runtime:synthetic-private@${host}/commercehub_production?sslmode=verify-full`,
  COMMERCEHUB_PRODUCTION_DATABASE_HOST: host, BETTER_AUTH_URL: "https://portfolio.example.test",
  BETTER_AUTH_SECRET: "synthetic-independent-auth-secret-1234567890",
};
const smtp = { EMAIL_TRANSPORT: "smtp", EMAIL_FROM: "portfolio@example.test", SMTP_HOST: "smtp.example.test", SMTP_PORT: "587", SMTP_USER: "synthetic-user", SMTP_PASSWORD: "synthetic-private" };

test("only SMTP can fall back to local dotenv; production DB, auth and origin must come from operator", () => {
  const env = prepareRuntimeEnvironment({ NODE_ENV: "development" }, { ...smtp, ...operator });
  assert.equal(env.SMTP_PASSWORD, smtp.SMTP_PASSWORD);
  assert.equal(env.DATABASE_URL, undefined);
  assert.equal(env.COMMERCEHUB_PRODUCTION_DATABASE_HOST, undefined);
  assert.equal(env.BETTER_AUTH_SECRET, undefined);
  assert.equal(env.BETTER_AUTH_URL, undefined);
  assert.equal(env.NODE_ENV, "production");
  assert.equal(env.COMMERCEHUB_PAYMENTS_ENABLED, "false");
  assert.equal(env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED, "false");
});

test("isolated runtime environment excludes operator schema/test/gateway credentials and keeps SMTP overrides", () => {
  const env = prepareRuntimeEnvironment({ ...operator, PATH: "synthetic-path", COMMERCEHUB_SCHEMA_DATABASE_URL: "owner-private", COMMERCEHUB_SCHEMA_PREPARATION: "empty-production-v1", COMMERCEHUB_TEST_DATABASE_URL: "test-private", PGHOST: "wrong", RAZORPAY_KEY_SECRET: "gateway-private", NODE_OPTIONS: "--conditions=react-server", SMTP_USER: "operator-user" }, smtp);
  for (const key of ["COMMERCEHUB_SCHEMA_DATABASE_URL", "COMMERCEHUB_SCHEMA_PREPARATION", "COMMERCEHUB_TEST_DATABASE_URL", "PGHOST", "RAZORPAY_KEY_SECRET", "NODE_OPTIONS"]) assert.equal(env[key], undefined);
  assert.equal(env.SMTP_USER, "operator-user");
  assert.equal(env.PATH, "synthetic-path");
});

test("inspection validates offline and reports only status/key names, never private values", async () => {
  const report = await inspectRuntimeConfiguration(prepareRuntimeEnvironment(operator, smtp));
  assert.equal(report.ready, true);
  assert.equal(report.databaseConnected, false);
  assert.equal(report.emailSent, false);
  for (const value of ["synthetic-private", operator.BETTER_AUTH_SECRET!, host, smtp.EMAIL_FROM]) assert(!JSON.stringify(report).includes(value));
});

test("unconfirmed origin stays unset and blocks readiness without a fabricated production URL", async () => {
  const env = prepareRuntimeEnvironment({ ...operator, BETTER_AUTH_URL: undefined }, smtp);
  const report = await inspectRuntimeConfiguration(env);
  assert.equal(env.BETTER_AUTH_URL, undefined);
  assert.equal(report.ready, false);
  assert.deepEqual(report.missing, ["BETTER_AUTH_URL"]);
  assert.equal(report.checks.production_authentication, "BLOCKED");
  assert.equal(report.checks.smtp_configuration_only, "PASS");
});

test("explicit enabled payments and a development database are rejected by unchanged guards", async () => {
  for (const patch of [{ COMMERCEHUB_PAYMENTS_ENABLED: "true" }, { NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "true" }, { DATABASE_URL: operator.DATABASE_URL!.replace("commercehub_production", "commercehub_dev") }]) {
    const report = await inspectRuntimeConfiguration(prepareRuntimeEnvironment({ ...operator, ...patch }, smtp));
    assert.equal(report.ready, false);
    assert.equal(report.checks.production_environment_and_runtime_target, "BLOCKED");
  }
});

test("complete but rejected configuration identifies the exact policy rule without leaking values", async () => {
  const cases: Array<[Partial<NodeJS.ProcessEnv>, string]> = [
    [{ DATABASE_URL: operator.DATABASE_URL!.replace("commercehub_app_runtime", "commercehub_schema_owner") }, "database role"],
    [{ DATABASE_URL: operator.DATABASE_URL!.replace("verify-full", "require") }, "verified TLS"],
    [{ DATABASE_URL: operator.DATABASE_URL! + "&pgbouncer=true" }, "database URL options"],
    [{ DATABASE_URL: operator.DATABASE_URL! + "&sslmode=verify-full" }, "database URL options"],
    [{ COMMERCEHUB_PRODUCTION_DATABASE_HOST: host + "/" }, "pinned direct Neon hostname"],
    [{ COMMERCEHUB_PRODUCTION_DATABASE_HOST: host.replace("offline-production", "other-production") }, "database hostname"],
    [{ COMMERCEHUB_PAYMENTS_ENABLED: "False" }, "both payment flags must be false"],
    [{ COMMERCEHUB_CATALOG_APPROVAL: "unapproved" }, "reviewed INR portfolio catalog approval"],
    [{ DATABASE_URL: "synthetic-private-invalid-url" }, "database URL"],
    [{ DATABASE_URL: operator.DATABASE_URL!.replace("commercehub_production", "%ZZ") }, "database URL encoding"],
  ];
  for (const [patch, expected] of cases) {
    const report = await inspectRuntimeConfiguration(prepareRuntimeEnvironment({ ...operator, ...patch }, smtp));
    assert.deepEqual(report.missing, []);
    assert.equal(report.ready, false);
    assert.equal(report.failedChecks.production_environment_and_runtime_target, expected);
    assert.equal(report.checks.production_authentication, "PASS");
    assert.equal(report.checks.smtp_configuration_only, "PASS");
    assert.equal(report.databaseConnected, false);
    const serialized = JSON.stringify(report);
    for (const value of ["synthetic-private", operator.BETTER_AUTH_SECRET!, host, smtp.EMAIL_FROM]) assert(!serialized.includes(value));
  }
});

test("excluded operator settings are reported as names and do not become isolated-runtime causes", async () => {
  const source = { ...operator, PGHOST: "synthetic-private", COMMERCEHUB_SCHEMA_DATABASE_URL: "owner-private", DIRECT_URL: "alternative-private", RAZORPAY_KEY_SECRET: "gateway-private", NODE_OPTIONS: "--conditions=react-server" };
  assert.deepEqual(excludedOperatorVariables(source), ["COMMERCEHUB_SCHEMA_DATABASE_URL", "DIRECT_URL", "NODE_OPTIONS", "PGHOST", "RAZORPAY_KEY_SECRET"]);
  const report = await inspectRuntimeConfiguration(prepareRuntimeEnvironment(source, smtp));
  assert.equal(report.ready, true);
  assert.deepEqual(report.failedChecks, {});
});
