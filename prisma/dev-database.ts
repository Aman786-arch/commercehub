import { loadEnvConfig } from "@next/env";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client";

export class SeedSafetyError extends Error {}

export function validateDevelopmentTarget(connectionString: string | undefined, nodeEnv: string | undefined): string {
  if (nodeEnv && nodeEnv !== "development") {
    throw new SeedSafetyError("Catalog scripts require development mode; production and test targets are refused.");
  }
  if (!connectionString || /[<>]/.test(connectionString)) {
    throw new SeedSafetyError("Set a real development DATABASE_URL; placeholder or missing values are refused.");
  }
  let url: URL;
  try { url = new URL(connectionString); } catch {
    throw new SeedSafetyError("DATABASE_URL must be a valid PostgreSQL URL.");
  }
  let database: string;
  try { database = decodeURIComponent(url.pathname.slice(1)); } catch {
    throw new SeedSafetyError("DATABASE_URL has an invalid database path.");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || database !== "commercehub_dev") {
    throw new SeedSafetyError("Refusing connection: DATABASE_URL must target exactly commercehub_dev.");
  }
  return connectionString;
}

export function developmentConnectionString(): string {
  if (process.env.VERCEL === "1") throw new SeedSafetyError("Development seed scripts are forbidden on Vercel.");
  // Reject production before reading development environment files as well.
  if (process.env.NODE_ENV && process.env.NODE_ENV !== "development") {
    throw new SeedSafetyError("Catalog scripts require development mode.");
  }
  loadEnvConfig(process.cwd(), true);
  return validateDevelopmentTarget(process.env.DATABASE_URL, process.env.NODE_ENV);
}

export function createDevelopmentClient(): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: developmentConnectionString(),
      max: 1,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 5_000,
    }),
    // Never emit database errors or connection details through Prisma logging.
    log: [],
  });
}

/** Check the actual server identity on the same transaction used for all work. */
export async function assertDevelopmentDatabase(tx: Prisma.TransactionClient): Promise<void> {
  const [database] = await tx.$queryRaw<{ name: string; schema: string }[]>`
    SELECT current_database() AS name, current_schema() AS schema
  `;
  if (database?.name !== "commercehub_dev" || database.schema !== "public") {
    throw new SeedSafetyError("Refusing operation: server must report commercehub_dev with the public schema.");
  }
}

export async function runDatabaseScript(work: (client: PrismaClient) => Promise<void>): Promise<void> {
  let client: PrismaClient | undefined;
  try {
    client = createDevelopmentClient();
    await work(client);
  } catch (error) {
    if (error instanceof SeedSafetyError) {
      console.error(error.message);
    } else {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : "unknown";
      const safeCode = /^[A-Z0-9_]{2,30}$/.test(code) ? code : "unknown";
      console.error(`Database operation failed (${safeCode}). Check local connectivity, credentials, and applied schema. Connection details suppressed.`);
    }
    process.exitCode = 1;
  } finally {
    if (client) {
      try { await client.$disconnect(); } catch {
        console.error("Database client cleanup failed; connection details suppressed.");
        process.exitCode = 1;
      }
    }
  }
}
