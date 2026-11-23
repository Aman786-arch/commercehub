import {spawnSync} from 'node:child_process';
// Container build only: no private runtime configuration or database credentials enter the build.
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|HOME|TMP|TEMP|SYSTEMROOT|WINDIR)$/i.test(k)));
Object.assign(env,{
 NODE_ENV:'production',VERCEL:'1',VERCEL_ENV:'production',NODE_OPTIONS:'--import=./services/demo/block-database.mjs',
 DATABASE_URL:'postgresql://commercehub_app_runtime:synthetic@ep-offline-production.c-3.ap-southeast-1.aws.neon.tech/commercehub_production?sslmode=verify-full',
 COMMERCEHUB_PRODUCTION_DATABASE_HOST:'ep-offline-production.c-3.ap-southeast-1.aws.neon.tech',COMMERCEHUB_CATALOG_APPROVAL:'inr-portfolio-v1',
 COMMERCEHUB_PAYMENTS_ENABLED:'false',NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED:'false',
 BETTER_AUTH_SECRET:'synthetic-build-configuration-secret-123456789',BETTER_AUTH_URL:'https://commercehub-aman.vercel.app',
 EMAIL_TRANSPORT:'smtp',EMAIL_FROM:'review@example.test',SMTP_HOST:'smtp.example.test',SMTP_PORT:'587',SMTP_USER:'synthetic',SMTP_PASSWORD:'synthetic',
});
const result=spawnSync(process.execPath,['node_modules/next/dist/bin/next','build'],{env,stdio:'inherit'});process.exitCode=result.status??1;
