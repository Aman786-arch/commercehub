import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { migrationFailureCategory, redactMigrationLog } from "./migration-diagnostics";

test("Prisma 7 config loads in a bare isolated Node child without tsx or aliases",()=>{
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA)$/i.test(k))) as NodeJS.ProcessEnv;
  Object.assign(env,{NODE_ENV:"production",DEMO_DATABASE_HOST:"ep-demo-only.c-3.ap-southeast-1.aws.neon.tech",DEMO_SCHEMA_DATABASE_URL:"postgresql://commercehub_demo_schema_owner:synthetic@ep-demo-only.c-3.ap-southeast-1.aws.neon.tech/commercehub_demo?sslmode=verify-full",DEMO_SCHEMA_PREPARATION:"empty-demo-v1",DEMO_SCHEMA_AUTHORIZATION:"initialize-empty-commercehub-demo-v1"});
  // Load config only. The CLI migration dispatcher is never invoked and all sockets are blocked.
  const code=`const net=require('node:net');net.Socket.prototype.connect=function(){throw Error('CONFIG_VALIDATION_NETWORK_FORBIDDEN')};process.argv=['node','prisma','migrate','deploy','--config','prisma.demo.config.ts'];require('@prisma/config').loadConfigFromFile({configFile:'prisma.demo.config.ts'}).then(r=>{if(r.error){console.log(JSON.stringify({category:r.error._tag}));process.exitCode=1}else if(r.config.datasource.url!==process.env.DEMO_SCHEMA_DATABASE_URL){process.exitCode=2}else console.log('CONFIG_LOAD_PASS_NO_DATABASE_CONNECTION')}).catch(()=>{console.log('CONFIG_LOAD_FAILED_DETAILS_SUPPRESSED');process.exitCode=1});`;
  const r=spawnSync(process.execPath,["-e",code],{env,encoding:"utf8",windowsHide:true});
  assert.equal(r.status,0,`Isolated config load failed: ${r.stdout.trim()}`);assert.match(r.stdout,/CONFIG_LOAD_PASS_NO_DATABASE_CONNECTION/);
});
test("migration diagnostic categories do not disclose raw messages",()=>{
  for(const [message,expected] of [["Failed to load config: Cannot find module '@/lib/deployment-policy'","MODULE_RESOLUTION"],["ERR_REQUIRE_ESM","MODULE_FORMAT"],["Failed to load config file","CONFIG_LOAD"],["P1000 password=private","DATABASE_AUTHENTICATION"],["P1001 private host","DATABASE_CONNECTION"],["P1011 certificate private","DATABASE_TLS"],["P3018 private SQL","MIGRATION_ENGINE"],["private-unknown-token","UNCLASSIFIED"]])assert.equal(migrationFailureCategory(message),expected);
  assert.equal(migrationFailureCategory("","ENOENT"),"LAUNCHER_NOT_FOUND");
});
test("new private logs redact connection details and secret assignments",()=>{
  const url="postgresql://commercehub_demo_schema_owner:encoded%2Bprivate@ep-private.c-3.example.neon.tech/commercehub_demo?sslmode=verify-full";
  const input=`${url}\nencoded+private ep-private.c-3.example.neon.tech commercehub_demo_schema_owner\nhttps://private.example/path token=hidden-value`;
  const result=redactMigrationLog(input,url);
  for(const secret of [url,"encoded+private","encoded%2Bprivate","ep-private.c-3.example.neon.tech","commercehub_demo_schema_owner","https://private.example/path","hidden-value"])assert(!result.includes(secret));
});
