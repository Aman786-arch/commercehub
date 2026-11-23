import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { assertStorefrontEnvironment, assertVercelEnvironment, publicDeployment } from "./deployment-policy";
import { verifyProductionConnection, type GuardConnection } from "./production-database";
import pgPackage from "pg/package.json";

const globalForPrisma = globalThis as unknown as {
  commerceHubPrisma?: PrismaClient;
};

let prisma: PrismaClient | undefined;

/** Call only from Node.js server code when database access is actually needed. */
export function getPrisma(): PrismaClient {
  const production = publicDeployment(process.env);
  // Validate before cache lookup too: a test injection must never bypass a
  // public deployment's target checks, or leak into its runtime.
  if (production) {
    const [major, minor] = pgPackage.version.split(".").map(Number);
    if (!(major > 8 || (major === 8 && minor >= 20))) throw new Error("Production requires pg with awaited onConnect verification.");
    if (process.env.VERCEL === "1") assertVercelEnvironment(process.env);
    else assertStorefrontEnvironment(process.env);
    if (globalForPrisma.commerceHubPrisma) throw new Error("Production Prisma injection forbidden.");
  }
  if (prisma) return prisma;
  if (!production && globalForPrisma.commerceHubPrisma) {
    prisma = globalForPrisma.commerceHubPrisma;
    return prisma;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString || /[<>]/.test(connectionString)) {
    throw new Error(
      "Database configuration unavailable. See docs/database.md.",
    );
  }

  const config = {
    connectionString,
    max: 5,
    connectionTimeoutMillis: production ? 15_000 : 5_000,
    idleTimeoutMillis: 30_000,
    ...(production ? { onConnect: (client: unknown) => verifyProductionConnection(client as GuardConnection, process.env) } : {}),
  };
  const adapter = new PrismaPg(config);
  prisma = new PrismaClient({ adapter, log: [] });

  // Reuse the pool across Next.js development hot reloads.
  if (process.env.NODE_ENV !== "production") {
    globalForPrisma.commerceHubPrisma = prisma;
  }

  return prisma;
}
