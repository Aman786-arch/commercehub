// Real installed Prisma engine + adapter + pg pool, but a non-network driver.
// No database URL, socket, migration, fixture or PostgreSQL server is involved.
import "server-only";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import * as generated from "../src/generated/prisma/client.ts";
import { safeFailure, testPoolOptions, warmTestPool, withTestTransactionBudget } from "./checkout-test-runtime.mjs";

const { PrismaClient } = generated.default ?? generated;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
class OfflineClient extends EventEmitter {
  _queryable = true;
  _ending = false;
  connect(callback) { queueMicrotask(() => callback(null)); }
  async query() { return { fields: [], rows: [], rowCount: 1 }; }
  end(callback) { queueMicrotask(() => { this.emit("end"); callback?.(); }); }
  ref() {}
  unref() {}
}
function fixture(options = {}) {
  const pool = new pg.Pool({ ...testPoolOptions, max: 1, Client: OfflineClient, ...options });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool), log: [] });
  return { pool, prisma, async close() { try { await prisma.$disconnect(); } finally { await pool.end(); } } };
}

test("real Prisma reports P2028 when awaited connection preflight exceeds maxWait", async () => {
  const f = fixture({ onConnect: () => sleep(100) });
  let invoked = false;
  try {
    await f.prisma.$connect();
    await assert.rejects(() => f.prisma.$transaction(async () => { invoked = true; }, { maxWait: 15, timeout: 1000 }), error => {
      assert.equal(error.code, "P2028");
      assert.equal(safeFailure(error).reason, "transaction_start_timeout");
      return true;
    });
    assert.equal(invoked, false);
  } finally { await f.close(); }
});
test("real Prisma separately reports P2028 for an expired running transaction", async () => {
  const f = fixture();
  try {
    await f.prisma.$connect();
    await assert.rejects(() => f.prisma.$transaction(async tx => {
      await sleep(100);
      await tx.$executeRawUnsafe("SELECT 1");
    }, { maxWait: 1000, timeout: 15 }), error => {
      assert.equal(error.code, "P2028");
      assert.equal(safeFailure(error).reason, "transaction_execution_timeout");
      return true;
    });
  } finally { await f.close(); }
});
test("persistent warmed pool avoids repeating slow guard under Prisma acquisition deadline", async () => {
  let checks = 0;
  const f = fixture({ onConnect: async () => { checks++; await sleep(100); } });
  try {
    await f.prisma.$connect();
    await warmTestPool(f.pool, 1);
    // No idle eviction: same verified physical client is reused.
    await f.prisma.$transaction(async tx => { await tx.$executeRawUnsafe("SELECT 1"); }, { maxWait: 1000, timeout: 1000 });
    assert.equal(checks, 1);
    const isolated = withTestTransactionBudget(f.prisma);
    await isolated.$transaction(async tx => { await sleep(50); await tx.$executeRawUnsafe("SELECT 1"); }, { maxWait: 1, timeout: 1, isolationLevel: "ReadCommitted" });
    assert.equal(checks, 1);
  } finally { await f.close(); }
});
test("idle eviction repeats verification; runner's persistent pool preserves its warm clients", async () => {
  for (const idleTimeoutMillis of [10, testPoolOptions.idleTimeoutMillis]) {
    let checks = 0;
    const f = fixture({ idleTimeoutMillis, onConnect: async () => { checks++; } });
    try {
      await warmTestPool(f.pool, 1);
      await sleep(100);
      await warmTestPool(f.pool, 1);
      assert.equal(checks, idleTimeoutMillis ? 2 : 1);
    } finally { await f.close(); }
  }
});
