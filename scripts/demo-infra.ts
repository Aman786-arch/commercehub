// Read-only by default. Never loads .env.local, provisions resources or uses acceptance/production credentials.
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { demoSchemaTarget, DEMO_AUTHORIZATIONS } from "../src/lib/demo/infrastructure-policy";
import { demoRuntimeConfig, verifyDemoConnection } from "../src/lib/demo/runtime-policy";
import { demoGrantsPlan, verifyDemoSchema } from "../src/lib/demo/schema-policy";
import { openDemoDatabase } from "../src/lib/demo/database";
import { reviewedTestMigrations } from "./checkout-test-config.mjs";
import { DemoMigrationFailure, migrationFailureCategory, redactMigrationLog } from "../src/lib/demo/migration-diagnostics";

const mode=process.argv[2]??"--inventory";
const dir=new URL("../.local/demo-infra/",import.meta.url);
let stage="configuration";
let migrationLog: string | undefined;
async function save(name:string,data:unknown,flag:"w"|"wx"="w"){await mkdir(dir,{recursive:true});await writeFile(new URL(name,dir),JSON.stringify(data,null,2),{mode:0o600,flag});}
async function main(){
  if(!["--inventory","--plan","--schema-preflight","--schema-check","--runtime-preflight","--migrate","--grants"].includes(mode))throw Error("Unknown demo infrastructure mode.");
  const reviewed=await reviewedTestMigrations();
  if(mode==="--inventory"){
    const names=["DEMO_DATABASE_URL","DEMO_DATABASE_HOST","DEMO_SCHEMA_DATABASE_URL","DEMO_BACKEND_ORIGIN","DEMO_SERVICE_ORIGIN","DEMO_STOREFRONT_ORIGIN","DEMO_SERVICE_SHARED_SECRET","DEMO_SESSION_SECRET","DEMO_RAZORPAY_KEY_ID","DEMO_RAZORPAY_KEY_SECRET","DEMO_RAZORPAY_WEBHOOK_SECRET"];
    const report={mode:"CONFIGURATION_ONLY_NO_CONNECTION",configured:Object.fromEntries(names.map(n=>[n,Boolean(process.env[n])])),reviewedMigrations:reviewed.length,externalResourcesCreated:0,databaseMutations:0};
    await save("inventory.json",report);console.log(JSON.stringify(report));return;
  }
  if(mode==="--plan"){
    const sql=demoGrantsPlan();await mkdir(dir,{recursive:true});await writeFile(new URL("runtime-grants.sql",dir),sql,{mode:0o600});
    const report={mode:"OFFLINE_PLAN_ONLY",database:"commercehub_demo",runtimeRole:"commercehub_demo_runtime",schemaRole:"commercehub_demo_schema_owner",grantsSha256:createHash("sha256").update(sql).digest("hex"),reviewedMigrations:reviewed.map(m=>({name:m.name,sha256:createHash("sha256").update(m.sql).digest("hex")})),mutationsPerformed:0};
    await save("plan.json",report);console.log(JSON.stringify(report));return;
  }
  if(mode==="--runtime-preflight"){
    if(!process.env.DEMO_DATABASE_URL){const report={mode,status:"UNCONFIGURED",physicalDatabaseVerified:false,mutationsPerformed:0};await save("runtime-preflight.json",report);console.log(JSON.stringify(report));return;}
    const {db,close}=await openDemoDatabase(demoRuntimeConfig());
    try{const counts=await db.$transaction(async tx=>{await tx.$executeRaw`SET TRANSACTION READ ONLY`;return {users:await tx.user.count(),orders:await tx.order.count(),attempts:await tx.paymentAttempt.count(),variants:await tx.productVariant.count()};});const report={mode,status:"PASS",physicalDatabaseVerified:true,authenticMigrationHistory:true,minimumGrantsVerified:true,counts,mutationsPerformed:0};await save("runtime-preflight.json",report);console.log(JSON.stringify(report));}finally{await close();}return;
  }
  const operation=mode==="--migrate"?"migrate":mode==="--grants"?"grants":null;
  stage="authorization";
  if(operation&&(process.argv.length!==4||process.argv[3]!=="--authorize="+DEMO_AUTHORIZATIONS[operation]))throw Error("Explicit operator authorization required.");
  if(!process.env.DEMO_SCHEMA_DATABASE_URL&&!operation){const report={mode,status:"UNCONFIGURED",physicalDatabaseVerified:false,mutationsPerformed:0};await save("schema-preflight.json",report);console.log(JSON.stringify(report));return;}
  stage="target-validation";
  const target=demoSchemaTarget(),require=createRequire(import.meta.url),pg=require("pg");
  const client=new pg.Client({connectionString:target.connectionString,connectionTimeoutMillis:15000});
  try{
    stage="database-preflight";
    await client.connect();await verifyDemoConnection(client,target,"schema");await client.query("BEGIN READ ONLY");
    if(["--schema-preflight","--migrate"].includes(mode)){
      const result=await client.query(`SELECT EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace)
        OR EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace)
        OR EXISTS(SELECT 1 FROM pg_type WHERE typnamespace='public'::regnamespace AND typtype IN ('e','d')) AS occupied`);
      if(result.rows[0].occupied!==false)throw Error("Demo database must be genuinely empty. Retained/failed evidence will not be reset.");
    }else await verifyDemoSchema(client,reviewed,false);
    if(operation==="grants"){
      const role=(await client.query(`SELECT NOT(rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AND rolcanlogin
        AND NOT pg_has_role(rolname,'commercehub_demo_schema_owner','MEMBER')
        AND NOT pg_has_role(rolname,'neon_superuser','MEMBER') AS safe
        FROM pg_roles WHERE rolname='commercehub_demo_runtime'`)).rows[0];
      if(role?.safe!==true)throw Error("Demo runtime role rejected.");
    }
    await client.query("COMMIT");
    if(operation==="migrate"){
      stage="prisma-migration";
      // Prisma, not custom SQL, creates and records authentic migration execution history.
      const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA)$/i.test(k))) as NodeJS.ProcessEnv;
      Object.assign(env,{NODE_ENV:"production",DEMO_SCHEMA_DATABASE_URL:target.connectionString,DEMO_DATABASE_HOST:target.hostname,DEMO_SCHEMA_PREPARATION:"empty-demo-v1",DEMO_SCHEMA_AUTHORIZATION:DEMO_AUTHORIZATIONS.migrate});
      const result=spawnSync(process.execPath,["node_modules/prisma/build/index.js","migrate","deploy","--config","prisma.demo.config.ts"],{env,encoding:"utf8",windowsHide:true});
      const output=(result.stdout??"")+(result.stderr??"");
      migrationLog=`migration-${randomUUID()}-private.log`;
      await mkdir(dir,{recursive:true});await writeFile(new URL(migrationLog,dir),redactMigrationLog(output,target.connectionString),{mode:0o600,flag:"wx"});
      const spawnCode=result.error&&"code" in result.error&&typeof result.error.code==="string"?result.error.code:undefined;
      if(result.status!==0)throw new DemoMigrationFailure(migrationFailureCategory(output,spawnCode),result.status);
      stage="post-migration-schema-check";
      await client.query("BEGIN READ ONLY");await verifyDemoSchema(client,reviewed,false);await client.query("COMMIT");
    }else if(operation==="grants"){await client.query("BEGIN");await client.query(demoGrantsPlan());await client.query("COMMIT");}
    const report={mode,status:"PASS",physicalDatabaseVerified:true,mutationsPerformed:operation??"NONE",authenticMigrationHistory:mode!=="--schema-preflight",migrationLog};await save(`schema-result-${randomUUID()}.json`,report,"wx");console.log(JSON.stringify(report));
  }finally{await client.end();}
}
main().catch(error=>{console.error(JSON.stringify({status:"BLOCKED",mode,stage,errorCategory:error instanceof DemoMigrationFailure?error.category:migrationFailureCategory(error instanceof Error?error.message:""),...(error instanceof DemoMigrationFailure?{exitCode:error.exitCode}:{}),migrationLog,details:"SUPPRESSED",mutationAuthorizationRequired:["--migrate","--grants"].includes(mode)}));process.exitCode=1;});
