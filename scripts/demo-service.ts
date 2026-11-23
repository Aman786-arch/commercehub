// Separate process only. No .env.local loading, global Prisma injection, deployment or provisioning.
import { createDemoHttpServer, demoListenConfig } from "../src/lib/demo/http-server";
import { demoRuntimeConfig } from "../src/lib/demo/runtime-policy";
import { openDemoDatabase } from "../src/lib/demo/database";
import { demoRepository } from "../src/lib/demo/repository";
import { demoGateway } from "../src/lib/demo/gateway";
import { createDemoService } from "../src/lib/demo/service";
async function main() {
    const config = demoRuntimeConfig();
    const { port, host } = demoListenConfig();
    const { db, close } = await openDemoDatabase(config);
    const handle = createDemoService(config, demoRepository(db), demoGateway(config.keyId, config.keySecret));
    const server = createDemoHttpServer(config.serviceOrigin, handle);
    server.listen(port, host, () => console.log("Dedicated demo service listening."));
    const stop = () => server.close(() => { void close(); });
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
}
main().catch(() => { console.error("DEMO_SERVICE_STARTUP_REJECTED_DETAILS_SUPPRESSED"); process.exitCode = 1; });
