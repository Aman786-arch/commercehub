import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as {
  commerceHubPrisma?: PrismaClient;
};

let prisma: PrismaClient | undefined;

/** Call only from Node.js server code when database access is actually needed. */
export function getPrisma(): PrismaClient {
  if (prisma) return prisma;
  if (globalForPrisma.commerceHubPrisma) {
    prisma = globalForPrisma.commerceHubPrisma;
    return prisma;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || /[<>]/.test(connectionString)) {
    throw new Error(
      "Set DATABASE_URL to a development PostgreSQL connection string before using the database. See docs/database.md.",
    );
  }

  const adapter = new PrismaPg({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
  prisma = new PrismaClient({ adapter, log: [] });

  // Reuse the pool across Next.js development hot reloads.
  if (process.env.NODE_ENV !== "production") {
    globalForPrisma.commerceHubPrisma = prisma;
  }

  return prisma;
}
