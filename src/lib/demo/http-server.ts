import { createServer } from "node:http";

export function demoListenConfig(env: Record<string, string | undefined> = process.env) {
    const port = Number(env.PORT ?? 3830);
    const host = env.DEMO_BIND_HOST ?? "127.0.0.1";
    if (!Number.isInteger(port) || port < 1024 || port > 65535 || !["127.0.0.1", "0.0.0.0"].includes(host))
        throw new Error("Demo listener configuration rejected.");
    return { port, host };
}

/** Construct only after runtime identity, TLS, schema and grant checks have passed. */
export function createDemoHttpServer(serviceOrigin: string, handle: (request: Request) => Promise<Response>) {
    const server = createServer(async (req, res) => {
        try {
            const chunks: Buffer[] = [];
            let size = 0;
            for await (const chunk of req) {
                size += chunk.length;
                if (size > 65536) {
                    res.writeHead(413);
                    res.end();
                    return;
                }
                chunks.push(chunk);
            }
            const path = req.url ?? "/";
            if (!path.startsWith("/") || path.startsWith("//")) {
                res.writeHead(404);
                res.end();
                return;
            }
            // Railway probes use their own Host. Expose no database or configuration details.
            if (path === "/healthz" && req.method === "GET") {
                res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
                res.end('{"status":"ok"}');
                return;
            }
            const headers = new Headers();
            for (const [key, value] of Object.entries(req.headers))
                if (value) headers.set(key, Array.isArray(value) ? value.join(",") : value);
            const response = await handle(new Request(serviceOrigin + path, { method: req.method, headers, ...(["GET", "HEAD"].includes(req.method ?? "GET") ? {} : { body: Buffer.concat(chunks) }) }));
            res.writeHead(response.status, Object.fromEntries(response.headers));
            res.end(Buffer.from(await response.arrayBuffer()));
        }
        catch {
            res.writeHead(503);
            res.end('{"error":"Demo unavailable."}');
        }
    });
    server.requestTimeout = 30000;
    server.headersTimeout = 15000;
    return server;
}
