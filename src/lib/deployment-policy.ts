export const PRODUCTION_DATABASE = "commercehub_production";
export const PRODUCTION_ROLE = "commercehub_app_runtime";
export const SCHEMA_ROLE = "commercehub_schema_owner";
export const TEST_ENDPOINT = "ep-fragrant-fog-azovl3lv.c-3.ap-southeast-1.aws.neon.tech";
export const CATALOG_APPROVAL = "inr-portfolio-v1";
export const PRODUCTION_ORIGIN = "https://commercehub-aman.vercel.app";

/** A fixed rule name only: never include URLs, credentials or provider errors. */
export class DeploymentConfigurationError extends Error {
  constructor(readonly check: string) {
    super(`Deployment configuration rejected: ${check}.`);
    this.name = "DeploymentConfigurationError";
  }
}

export function publicDeployment(env: NodeJS.ProcessEnv): boolean {
  return env.NODE_ENV === "production" || env.VERCEL === "1";
}
function requirePolicy(condition: unknown, name: string): asserts condition {
  if (!condition) throw new DeploymentConfigurationError(name);
}

/** Fail closed when the protected Vercel value is consumed by a future build. */
export function assertCanonicalProductionOrigin(origin: string) {
  requirePolicy(origin === PRODUCTION_ORIGIN, "canonical production origin");
}

/** Configuration only. No connection, environment-file loading or secret output. */
export function productionTarget(env: NodeJS.ProcessEnv, purpose: "runtime" | "schema" = "runtime") {
  const source = purpose === "runtime" ? env.DATABASE_URL : env.COMMERCEHUB_SCHEMA_DATABASE_URL;
  let target: URL;
  try { target = new URL(source ?? ""); } catch { throw new DeploymentConfigurationError("database URL"); }
  const host = env.COMMERCEHUB_PRODUCTION_DATABASE_HOST;
  requirePolicy(host && /^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(host) && !host.includes("-pooler."), "pinned direct Neon hostname");
  requirePolicy(host !== TEST_ENDPOINT && host.replace("-pooler.", ".") !== TEST_ENDPOINT, "isolated endpoint forbidden");
  requirePolicy(target.hostname === host, "database hostname");
  requirePolicy(["postgres:", "postgresql:"].includes(target.protocol) && (!target.port || target.port === "5432") && !target.hash, "database protocol/port");
  requirePolicy(decodeURIComponent(target.pathname.slice(1)) === PRODUCTION_DATABASE, "database identity");
  requirePolicy(decodeURIComponent(target.username) === (purpose === "runtime" ? PRODUCTION_ROLE : SCHEMA_ROLE), "database role");
  requirePolicy(target.password && !/[<>]/.test(source!), "private database credential");
  requirePolicy(target.searchParams.get("sslmode") === "verify-full" && env.NODE_TLS_REJECT_UNAUTHORIZED !== "0", "verified TLS");
  for (const key of target.searchParams.keys()) {
    requirePolicy(["sslmode", "channel_binding", "connect_timeout"].includes(key) && target.searchParams.getAll(key).length === 1, "database URL options");
  }
  for (const key of Object.keys(env)) {
    requirePolicy(!/^PG/i.test(key), "ambient PG overrides forbidden");
    requirePolicy(!/^COMMERCEHUB_TEST_/i.test(key), "test configuration forbidden");
  }
  return { connectionString: source!, hostname: host, database: PRODUCTION_DATABASE, role: purpose === "runtime" ? PRODUCTION_ROLE : SCHEMA_ROLE };
}

export function assertPortfolioEnvironment(env: NodeJS.ProcessEnv) {
  requirePolicy(env.COMMERCEHUB_PAYMENTS_ENABLED === "false" && env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED === "false", "both payment flags must be false");
  requirePolicy(!Object.keys(env).some(key => /^(?:NEXT_PUBLIC_)?RAZORPAY_/i.test(key) && env[key]), "gateway credentials forbidden for portfolio");
  requirePolicy(env.COMMERCEHUB_CATALOG_APPROVAL === CATALOG_APPROVAL, "reviewed INR portfolio catalog approval");
  requirePolicy(!env.COMMERCEHUB_SCHEMA_DATABASE_URL, "schema owner credential forbidden in app");
  requirePolicy(!env.COMMERCEHUB_SCHEMA_PREPARATION, "schema preparation mode forbidden in app");
  requirePolicy(!env.DIRECT_URL && !env.PRISMA_DATABASE_URL, "alternate database credentials forbidden");
  return productionTarget(env);
}

/** Explicit future activation contract; never inferred from a key or a UI flag. */
export function assertLiveCheckoutEnvironment(env: NodeJS.ProcessEnv) {
  requirePolicy(env.COMMERCEHUB_CHECKOUT_MODE === "razorpay-live-v1", "explicit live checkout mode");
  requirePolicy(env.VERCEL === "1" && env.VERCEL_ENV === "production" && env.NODE_ENV === "production", "live Vercel production target");
  requirePolicy(env.BETTER_AUTH_URL === PRODUCTION_ORIGIN, "canonical live checkout origin");
  requirePolicy(!env.AUTH_TRUSTED_IP_HEADER, "reviewed live proxy identity");
  requirePolicy(!env.COMMERCEHUB_CHECKOUT_PAUSED || ["true", "false"].includes(env.COMMERCEHUB_CHECKOUT_PAUSED), "checkout pause switch");
  requirePolicy(env.COMMERCEHUB_PAYMENTS_ENABLED === "true" && env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED === "true", "both live payment flags");
  requirePolicy(/^rzp_live_[A-Za-z0-9]+$/.test(env.RAZORPAY_KEY_ID ?? "") && (env.RAZORPAY_KEY_SECRET?.length ?? 0) >= 20, "live gateway credentials");
  requirePolicy((env.RAZORPAY_WEBHOOK_SECRET?.length ?? 0) >= 32 && env.RAZORPAY_WEBHOOK_SECRET !== env.RAZORPAY_KEY_SECRET, "independent live webhook secret");
  requirePolicy(!Object.keys(env).some(k => env[k] && (/^DEMO_/i.test(k) || /^NEXT_PUBLIC_(?:DEMO_|RAZORPAY_)/i.test(k))), "live demo and public credential isolation");
  requirePolicy(env.COMMERCEHUB_CATALOG_APPROVAL === CATALOG_APPROVAL, "reviewed INR catalog approval");
  requirePolicy(!env.COMMERCEHUB_SCHEMA_DATABASE_URL && !env.COMMERCEHUB_SCHEMA_PREPARATION && !env.DIRECT_URL && !env.PRISMA_DATABASE_URL, "runtime-only database credentials");
  return productionTarget(env);
}

export function liveCheckoutEnabled(env: NodeJS.ProcessEnv): boolean {
  try { assertLiveCheckoutEnvironment(env); return true; } catch { return false; }
}

/** Stop new purchases while preserving verification/webhooks for in-flight funds. */
export function livePurchasingEnabled(env: NodeJS.ProcessEnv): boolean {
  return liveCheckoutEnabled(env) && env.COMMERCEHUB_CHECKOUT_PAUSED !== "true";
}

export function assertStorefrontEnvironment(env: NodeJS.ProcessEnv) {
  if (env.COMMERCEHUB_CHECKOUT_MODE === "razorpay-live-staged-v1") return assertStagedLiveEnvironment(env);
  return env.COMMERCEHUB_CHECKOUT_MODE ? assertLiveCheckoutEnvironment(env) : assertPortfolioEnvironment(env);
}

/** Credential provisioning only. Both switches remain false; no gateway work. */
export function assertStagedLiveEnvironment(env: NodeJS.ProcessEnv) {
  requirePolicy(env.COMMERCEHUB_CHECKOUT_MODE === "razorpay-live-staged-v1", "explicit staged live mode");
  requirePolicy(env.VERCEL === "1" && env.VERCEL_ENV === "production" && env.NODE_ENV === "production", "staged Vercel production target");
  requirePolicy(env.BETTER_AUTH_URL === PRODUCTION_ORIGIN && !env.AUTH_TRUSTED_IP_HEADER, "staged canonical authentication");
  const names = ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"];
  requirePolicy(!Object.keys(env).some(k => env[k] && (/^DEMO_/i.test(k) || /^(?:NEXT_PUBLIC_)?RAZORPAY_/i.test(k) && !names.includes(k))), "staged credential isolation");
  const populated = names.filter(k => !!env[k]);
  requirePolicy(populated.length === 0 || populated.length === names.length, "complete staged credentials");
  if (populated.length) {
    requirePolicy(/^rzp_live_[A-Za-z0-9]+$/.test(env.RAZORPAY_KEY_ID ?? "") && (env.RAZORPAY_KEY_SECRET?.length ?? 0) >= 20, "staged live credentials");
    requirePolicy((env.RAZORPAY_WEBHOOK_SECRET?.length ?? 0) >= 32 && env.RAZORPAY_WEBHOOK_SECRET !== env.RAZORPAY_KEY_SECRET, "staged independent webhook secret");
  }
  // Preserve all portfolio identity/TLS/false-flag guards. Only the three private
  // names explicitly validated above may be provisioned under this mode.
  const portfolioEnv = { ...env };
  for (const key of names) delete portfolioEnv[key];
  return assertPortfolioEnvironment(portfolioEnv);
}

/** Default portfolio policy; Live requires explicit complete approval. Previews stay isolated. */
export function assertVercelEnvironment(env: NodeJS.ProcessEnv) {
  requirePolicy(env.VERCEL_ENV === "production", "preview deployments need separate reviewed infrastructure");
  requirePolicy(!env.AUTH_TRUSTED_IP_HEADER, "unreviewed proxy IP header forbidden; use conservative shared throttling");
  return assertStorefrontEnvironment(env);
}

export function prismaDatasource(env: NodeJS.ProcessEnv, args: string[]): string | undefined {
  if (args.some(arg => ["generate", "validate", "format"].includes(arg))) return undefined;
  const schemaPreparation = !!(env.COMMERCEHUB_SCHEMA_PREPARATION || env.COMMERCEHUB_SCHEMA_DATABASE_URL);
  if (!publicDeployment(env) && !schemaPreparation) {
    if (env.DATABASE_URL) {
      let url: URL;
      try { url = new URL(env.DATABASE_URL); } catch { throw new Error("Invalid development database configuration."); }
      requirePolicy(["postgres:", "postgresql:"].includes(url.protocol) && decodeURIComponent(url.pathname.slice(1)) === "commercehub_dev", "development Prisma target must be commercehub_dev");
    }
    return env.DATABASE_URL;
  }
  if (env.VERCEL === "1" || env.COMMERCEHUB_SCHEMA_PREPARATION !== "empty-production-v1" || args.join(" ") !== "migrate deploy") {
    throw new Error("Production database commands require the reviewed empty-schema preparation workflow.");
  }
  return productionTarget(env, "schema").connectionString;
}
