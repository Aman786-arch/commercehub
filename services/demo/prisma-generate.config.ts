import { defineConfig } from "prisma/config";
// Image generation only. No datasource and no environment loading.
export default defineConfig({schema:"../../prisma/schema.prisma"});
