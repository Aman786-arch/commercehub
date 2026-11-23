import { TEST_ENDPOINT } from "../deployment-policy";

export const DEMO_AUTHORIZATIONS = {
  migrate: "initialize-empty-commercehub-demo-v1",
  grants: "grant-commercehub-demo-runtime-v1",
} as const;
export function demoSchemaTarget(env = process.env) {
  const fail = () => { throw new Error("Dedicated demo schema target rejected."); };
  if (!env.DEMO_SCHEMA_DATABASE_URL || !env.DEMO_DATABASE_HOST || env.DEMO_SCHEMA_PREPARATION !== "empty-demo-v1" ||
    env.VERCEL || env.DATABASE_URL || env.DIRECT_URL || env.PRISMA_DATABASE_URL || env.DEMO_DATABASE_URL ||
    Object.keys(env).some(k => /^(PG|COMMERCEHUB_TEST_|COMMERCEHUB_SCHEMA_|RAZORPAY_)/i.test(k) && env[k]) || env.NODE_TLS_REJECT_UNAUTHORIZED === "0") fail();
  const url = new URL(env.DEMO_SCHEMA_DATABASE_URL!);
  const host = env.DEMO_DATABASE_HOST!;
  if (!/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(host) || host.includes("-pooler") || host === TEST_ENDPOINT || host === env.COMMERCEHUB_PRODUCTION_DATABASE_HOST ||
    url.hostname !== host || url.protocol !== "postgresql:" || url.port && url.port !== "5432" || url.hash || !url.password || /[<>]/.test(url.toString()) ||
    decodeURIComponent(url.pathname) !== "/commercehub_demo" || decodeURIComponent(url.username) !== "commercehub_demo_schema_owner" ||
    url.searchParams.get("sslmode") !== "verify-full" || [...url.searchParams.keys()].some(k => k !== "sslmode" || url.searchParams.getAll(k).length !== 1)) fail();
  return { hostname: host, connectionString: url.toString() };
}
export function demoMigrationDatasource(env: NodeJS.ProcessEnv, args: string[]) {
  const target = demoSchemaTarget(env);
  if (env.DEMO_SCHEMA_AUTHORIZATION !== DEMO_AUTHORIZATIONS.migrate || args[0] !== "migrate" || args[1] !== "deploy" ||
    args.slice(2).join(" ") !== "--config prisma.demo.config.ts") throw new Error("Only authorized demo migrate deploy is allowed.");
  return target.connectionString;
}
