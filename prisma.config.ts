import { loadEnvConfig } from "@next/env";
import { defineConfig } from "prisma/config";
import { prismaDatasource, publicDeployment } from "./src/lib/deployment-policy";

// Development matches Next.js env loading. Public/schema preparation uses only
// explicitly supplied variables, never development env files. No secret logging.
if (!publicDeployment(process.env) && !process.env.COMMERCEHUB_SCHEMA_PREPARATION && !process.env.COMMERCEHUB_SCHEMA_DATABASE_URL) loadEnvConfig(process.cwd(), true);

const url = prismaDatasource(process.env, process.argv.slice(2));

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  // Schema validation, client generation, and offline SQL generation need no URL.
  // Connecting commands use the guarded development or schema-owner URL.
  datasource: url
    ? { url }
    : undefined,
});
