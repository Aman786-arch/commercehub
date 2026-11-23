import "server-only";
import { createRequire } from "node:module";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import type { GuardConnection } from "@/lib/production-database";
import { demoRuntimeConfig, verifyDemoConnection } from "./runtime-policy";
import { reviewedTestMigrations } from "../../../scripts/checkout-test-config.mjs";
import { verifyDemoSchema } from "./schema-policy";
export async function openDemoDatabase(config: ReturnType<typeof demoRuntimeConfig>) {
    const require = createRequire(import.meta.url), pg = require("pg"), version = require("pg/package.json").version.split(".").map(Number);
    if (!(version[0] > 8 || version[0] === 8 && version[1] >= 20))
        throw new Error("Awaited connection verification required.");
    const pool = new pg.Pool({ connectionString: config.connectionString, max: 5, connectionTimeoutMillis: 15000, onConnect: (client: GuardConnection) => verifyDemoConnection(client, config) });
    pool.on("error", () => { console.error("DEMO_DATABASE_CONNECTION_FAILED"); });
    try {
        const client = await pool.connect();
        try {
            await client.query("BEGIN READ ONLY");
            await verifyDemoSchema(client, await reviewedTestMigrations());
            await client.query("COMMIT");
        }
        finally {
            client.release();
        }
        const db = new PrismaClient({ adapter: new PrismaPg(pool), log: [] });
        return { db, close: async () => { await db.$disconnect(); await pool.end(); } };
    }
    catch (error) {
        await pool.end();
        throw error;
    }
}
