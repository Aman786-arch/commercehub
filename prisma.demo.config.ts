// Dedicated one-time demo migration entrypoint. Never loads developer dotenv files.
import { defineConfig } from "prisma/config";
import { demoMigrationDatasource } from "./src/lib/demo/infrastructure-policy";
export default defineConfig({
  schema: "prisma/schema.prisma", migrations: { path: "prisma/migrations" },
  datasource: { url: demoMigrationDatasource(process.env, process.argv.slice(2)) },
});
