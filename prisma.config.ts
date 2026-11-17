import { loadEnvConfig } from "@next/env";
import { defineConfig } from "prisma/config";

// Match Next.js environment loading, including .env.local. Do not log credentials.
loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  // Schema validation, client generation, and offline SQL generation need no URL.
  // Commands that connect to PostgreSQL must receive a real DATABASE_URL.
  datasource: process.env.DATABASE_URL
    ? { url: process.env.DATABASE_URL }
    : undefined,
});
