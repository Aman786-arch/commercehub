import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { createDemoHttpServer, demoListenConfig } from "./http-server";
import { demoRuntimeConfig } from "./runtime-policy";

test("Railway listener accepts injected PORT and explicit container binding, retaining loopback default", () => {
    assert.deepEqual(demoListenConfig({}), { port: 3830, host: "127.0.0.1" });
    assert.deepEqual(demoListenConfig({ PORT: "8080", DEMO_BIND_HOST: "0.0.0.0" }), { port: 8080, host: "0.0.0.0" });
    for (const PORT of ["", "NaN", "80", "65536", "8080.1"]) assert.throws(() => demoListenConfig({ PORT }));
    assert.throws(() => demoListenConfig({ DEMO_BIND_HOST: "unexpected.example" }));
});

test("HTTP health probe is minimal; all other requests retain authenticated routing and body limits", async () => {
    const forwarded: Request[] = [];
    const server = createDemoHttpServer("https://demo.example", async req => {
        forwarded.push(req);
        return new Response(null, { status: 401 });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    const call = (path: string, method = "GET", body = "") => new Promise<{ status: number; body: string; headers: import("node:http").IncomingHttpHeaders }>((resolve, reject) => {
        const req = request({ hostname: "127.0.0.1", port: address.port, path, method, headers: { host: "healthcheck.railway.app" } }, res => {
            let data = "";
            res.setEncoding("utf8");
            res.on("data", chunk => { data += chunk; });
            res.on("end", () => resolve({ status: res.statusCode!, body: data, headers: res.headers }));
        });
        req.on("error", reject);
        req.end(body);
    });
    try {
        const health = await call("/healthz");
        assert.equal(health.status, 200);
        assert.equal(health.body, '{"status":"ok"}');
        assert.equal(health.headers["cache-control"], "no-store");
        assert.equal(forwarded.length, 0);
        for (const [path, method] of [["/session", "POST"], ["/healthz", "POST"], ["/healthz?bypass=1", "GET"], ["/webhooks/razorpay", "POST"]]) {
            assert.equal((await call(path, method)).status, 401);
            assert.equal(forwarded.at(-1)!.url, "https://demo.example" + path);
        }
        assert.equal((await call("//healthz")).status, 404);
        assert.equal((await call("/session", "POST", "x".repeat(65537))).status, 413);
        assert.equal(forwarded.length, 4);
        assert.equal(server.requestTimeout, 30000);
        assert.equal(server.headersTimeout, 15000);
    } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
});

test("Railway runtime rejects missing secrets, owner credentials and production databases before connecting", () => {
    const env: NodeJS.ProcessEnv = {
        NODE_ENV: "production", DEMO_SERVICE_RUNTIME: "isolated-demo-v1",
        DEMO_DATABASE_HOST: "ep-demo-only.c-3.ap-southeast-1.aws.neon.tech",
        DEMO_DATABASE_URL: "postgresql://commercehub_demo_runtime:fake@ep-demo-only.c-3.ap-southeast-1.aws.neon.tech/commercehub_demo?sslmode=verify-full",
        DEMO_SERVICE_ORIGIN: "https://demo.example", DEMO_STOREFRONT_ORIGIN: "https://commercehub-aman.vercel.app",
        DEMO_SERVICE_SHARED_SECRET: "a".repeat(48), DEMO_SESSION_SECRET: "b".repeat(48),
        DEMO_RAZORPAY_KEY_ID: "rzp_test_fixture", DEMO_RAZORPAY_KEY_SECRET: "fake-api-secret", DEMO_RAZORPAY_WEBHOOK_SECRET: "c".repeat(32),
    };
    assert.doesNotThrow(() => demoRuntimeConfig(env));
    for (const key of ["DEMO_SERVICE_SHARED_SECRET", "DEMO_SESSION_SECRET", "DEMO_RAZORPAY_KEY_ID", "DEMO_RAZORPAY_KEY_SECRET", "DEMO_RAZORPAY_WEBHOOK_SECRET"])
        assert.throws(() => demoRuntimeConfig({ ...env, [key]: undefined }));
    for (const name of ["commercehub_production", "commercehub_test"])
        assert.throws(() => demoRuntimeConfig({ ...env, DEMO_DATABASE_URL: env.DEMO_DATABASE_URL!.replace("/commercehub_demo?", `/${name}?`) }));
    assert.throws(() => demoRuntimeConfig({ ...env, DEMO_DATABASE_URL: env.DEMO_DATABASE_URL!.replace("commercehub_demo_runtime:", "commercehub_demo_schema_owner:") }));
    for (const key of ["DATABASE_URL", "DEMO_SCHEMA_DATABASE_URL", "NEXT_PUBLIC_DEMO_SESSION_SECRET"])
        assert.throws(() => demoRuntimeConfig({ ...env, [key]: "forbidden" }));
});
