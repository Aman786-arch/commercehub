import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { demoSchemaTarget, demoMigrationDatasource, DEMO_AUTHORIZATIONS } from "./infrastructure-policy";
import { assertDemoStorefrontScope } from "./storefront-scope";
import { demoProxyConfig } from "./config";
import { DEMO_GRANTS, demoGrantsPlan, verifyDemoGrants, verifyDemoSchema } from "./schema-policy";
import { reviewedTestMigrations } from "../../../scripts/checkout-test-config.mjs";

const schema:NodeJS.ProcessEnv={NODE_ENV:"production",DEMO_SCHEMA_DATABASE_URL:"postgresql://commercehub_demo_schema_owner:synthetic@ep-demo-only.c-3.ap-southeast-1.aws.neon.tech/commercehub_demo?sslmode=verify-full",DEMO_DATABASE_HOST:"ep-demo-only.c-3.ap-southeast-1.aws.neon.tech",DEMO_SCHEMA_PREPARATION:"empty-demo-v1"};
test("schema target is independent, pinned, TLS verified and restricted to its owner",()=>{
  assert.equal(demoSchemaTarget(schema).hostname,schema.DEMO_DATABASE_HOST);
  for(const patch of [{DATABASE_URL:"forbidden"},{DEMO_DATABASE_URL:"forbidden"},{PGHOST:"override"},{VERCEL:"1"},{NODE_TLS_REJECT_UNAUTHORIZED:"0"},{DEMO_SCHEMA_DATABASE_URL:schema.DEMO_SCHEMA_DATABASE_URL!.replace("/commercehub_demo?","/commercehub_production?")},{DEMO_SCHEMA_DATABASE_URL:schema.DEMO_SCHEMA_DATABASE_URL!.replace("/commercehub_demo?","/commercehub_test?")},{DEMO_SCHEMA_DATABASE_URL:schema.DEMO_SCHEMA_DATABASE_URL!.replace("schema_owner","runtime")},{DEMO_SCHEMA_DATABASE_URL:schema.DEMO_SCHEMA_DATABASE_URL!.replace("verify-full","require")}])assert.throws(()=>demoSchemaTarget({...schema,...patch}));
});
test("only explicitly authorized pinned Prisma v7 deploy can use the owner datasource",()=>{
  const env={...schema,DEMO_SCHEMA_AUTHORIZATION:DEMO_AUTHORIZATIONS.migrate};
  assert.equal(demoMigrationDatasource(env,["migrate","deploy","--config","prisma.demo.config.ts"]),schema.DEMO_SCHEMA_DATABASE_URL);
  for(const args of [["db","push"],["migrate","reset"],["migrate","resolve"],["migrate","dev"],["migrate","deploy"]])assert.throws(()=>demoMigrationDatasource(env,args));
  assert.throws(()=>demoMigrationDatasource(schema,["migrate","deploy","--config","prisma.demo.config.ts"]));
});
test("all three storefront demo variables are server-only; service credentials fail closed",()=>{
  const env={NODE_ENV:"production",DEMO_BACKEND_ORIGIN:"https://service.example",DEMO_STOREFRONT_ORIGIN:"https://store.example",DEMO_SERVICE_SHARED_SECRET:"x".repeat(64)} as NodeJS.ProcessEnv;
  assert.doesNotThrow(()=>assertDemoStorefrontScope(env));assert(demoProxyConfig(env));
  for(const key of ["DEMO_DATABASE_URL","DEMO_DATABASE_HOST","DEMO_SCHEMA_DATABASE_URL","DEMO_SESSION_SECRET","DEMO_RAZORPAY_KEY_ID","DEMO_RAZORPAY_KEY_SECRET","DEMO_RAZORPAY_WEBHOOK_SECRET","DEMO_SERVICE_RUNTIME","DEMO_SERVICE_ORIGIN","NEXT_PUBLIC_DEMO_SERVICE_SHARED_SECRET","NEXT_PUBLIC_DEMO_BACKEND_ORIGIN"])assert.throws(()=>demoProxyConfig({...env,[key]:"forbidden"}));
});
test("least privilege plan preserves immutable receipts and cannot fabricate migration history",()=>{
  const sql=demoGrantsPlan();assert.equal(Object.keys(DEMO_GRANTS).length,18);
  assert.deepEqual(DEMO_GRANTS.OrderItem,["SELECT","INSERT"]);assert.deepEqual(DEMO_GRANTS._prisma_migrations,["SELECT"]);assert.deepEqual(DEMO_GRANTS.Account,[]);
  assert(!/\b(DROP|TRUNCATE|CREATE ROLE|ALTER ROLE)\b/.test(sql));assert(!/INSERT INTO .*_prisma_migrations/i.test(sql));assert(!sql.includes('commercehub_production'));assert(!sql.includes('commercehub_test'));
});
test("runtime privilege inspection rejects excessive, missing and column-only grants",async()=>{
  const rows=Object.entries(DEMO_GRANTS).flatMap(([name,permissions])=>["SELECT","INSERT","UPDATE","DELETE","TRUNCATE","REFERENCES","TRIGGER"].map(privilege=>({name,privilege,allowed:permissions.includes(privilege),column_allowed:permissions.includes(privilege)})));
  await verifyDemoGrants({query:async()=>({rows})});
  for(const [name,privilege,allowed,column_allowed] of [["OrderItem","UPDATE",true,true],["Inventory","UPDATE",false,false],["Account","SELECT",false,true]] as const){const changed=rows.map(r=>r.name===name&&r.privilege===privilege?{...r,allowed,column_allowed}:r);await assert.rejects(()=>verifyDemoGrants({query:async()=>({rows:changed})}));}
});
test("demo rejects absent, incomplete and forged migration execution history",async()=>{
  const reviewed=await reviewedTestMigrations();
  await assert.rejects(()=>verifyDemoSchema({query:async()=>({rows:[{present:false}]})},reviewed),/migration history/);
  await assert.rejects(()=>verifyDemoSchema({query:async(sql:string)=>({rows:sql.includes("to_regclass")?[{present:true}]:[]})},reviewed),/history or schema/);
  const forged=reviewed.map(m=>({migration_name:m.name,checksum:"0".repeat(64),finished_at:new Date(),rolled_back_at:null,applied_steps_count:1}));
  await assert.rejects(()=>verifyDemoSchema({query:async(sql:string)=>({rows:sql.includes("to_regclass")?[{present:true}]:forged})},reviewed),/history or schema/);
});
test("Docker context and Node entrypoint contain no environment/evidence copies or migration entrypoint",async()=>{
  const docker=await readFile("services/demo/Dockerfile","utf8"),ignore=await readFile("services/demo/Dockerfile.dockerignore","utf8");
  assert(!/^COPY\s+\.\s/m.test(docker));assert(!/migrate deploy|--env-file/.test(docker));assert(docker.includes("USER node"));assert(docker.includes("--include=dev"));assert(ignore.startsWith("**\n"));assert(ignore.includes(".local/**"));assert(ignore.includes("**/.env*"));assert(ignore.includes("src/generated/**"));
  const bootstrap=await readFile("services/demo/bootstrap.psql","utf8");assert(bootstrap.indexOf("BEGIN READ ONLY")<bootstrap.indexOf("CREATE ROLE commercehub_demo_schema_owner"));assert(bootstrap.includes("demo_expected_host"));assert(bootstrap.includes("'commercehub_production','commercehub_test','commercehub_demo'"));
  const review=await readFile("services/demo/ReviewFrontend.Dockerfile","utf8");assert(review.includes("block-database.mjs"));assert(review.includes('"127.0.0.1"'));
  const blocked=spawnSync(process.execPath,["--import","./services/demo/block-database.mjs","-e","const net=require('node:net');try{net.connect({host:'127.0.0.1',port:5432});process.exitCode=2}catch(e){process.exitCode=e.message==='REVIEW_FRONTEND_DATABASE_NETWORK_FORBIDDEN'?0:1}"],{encoding:"utf8",windowsHide:true});assert.equal(blocked.status,0);
});
test("mutation helpers reject missing authorization before connecting",()=>{
  const result=spawnSync(process.execPath,["--conditions=react-server","--import","tsx","scripts/demo-infra.ts","--migrate"],{encoding:"utf8",windowsHide:true});
  assert.equal(result.status,1);assert(result.stderr.includes('"mutationAuthorizationRequired":true'));
  const browser=spawnSync(process.execPath,["scripts/demo-hosted-browser.mjs","--arm"],{encoding:"utf8",windowsHide:true});assert.equal(browser.status,1);assert(browser.stderr.includes('"paymentCompletionClaimed":false'));
});
