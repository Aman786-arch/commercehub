import "server-only";
import { allowedDemoRoute, DEMO_COOKIE, DEMO_SESSION_SECONDS } from "./contracts";
import { demoProxyConfig, type DemoProxyConfig } from "./config";
import { boundedBody, demoJson, DemoError, signedHeaders } from "./security";
/** Only explicit route modules call this boundary. Never forwards a browser URL or credentials. */
export async function proxyDemo(request: Request, path: string, supplied?: DemoProxyConfig | null, transport: typeof fetch = fetch) {
    try {
        const config = supplied === undefined ? demoProxyConfig() : supplied;
        const url = new URL(request.url);
        if (!allowedDemoRoute(path, request.method) || url.search)
            return demoJson({ error: "Not found." }, 404);
        if (!config)
            return demoJson({ error: "The interactive demo is being prepared. You can explore the collection below." }, 503);
        // Next may construct an internal localhost URL behind a reverse proxy.
        // Pin the actual Host and browser Origin; never trust forwarded host/proto headers.
        if ((request.headers.get("host") ?? url.host) !== new URL(config.storefrontOrigin).host || ["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "") || (request.headers.has("origin") && request.headers.get("origin") !== config.storefrontOrigin))
            throw new DemoError("Request rejected.", 403);
        if (request.method !== "GET" && (request.headers.get("origin") !== config.storefrontOrigin || request.headers.get("content-type")?.split(";")[0] !== "application/json"))
            throw new DemoError("Request rejected.", 403);
        const cookies = (request.headers.get("cookie") ?? "").split(";").map(s => s.trim()).filter(s => s.startsWith(DEMO_COOKIE + "="));
        if (cookies.length > 1)
            throw new DemoError("Invalid demo session.", 401);
        const token = cookies[0]?.slice(DEMO_COOKIE.length + 1) ?? "";
        if (token && !/^[a-f0-9]{64}$/.test(token))
            throw new DemoError("Invalid demo session.", 401);
        const body = await boundedBody(request);
        const upstream = await transport(config.backendOrigin + path, { method: request.method, headers: signedHeaders(config.sharedSecret, config.storefrontOrigin, request.method, path, body, token, request.headers.get("x-demo-csrf") ?? ""), ...(request.method === "GET" ? {} : { body }), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) });
        const data = await boundedBody(upstream, 131072);
        let output: unknown;
        try {
            output = JSON.parse(Buffer.from(data).toString("utf8"));
        }
        catch {
            throw new DemoError("Demo service unavailable.", 503);
        }
        const headers = new Headers();
        const fresh = upstream.headers.get("x-demo-new-session");
        if (upstream.ok && fresh) {
            if (path !== "/session" || request.method !== "POST" || !/^[a-f0-9]{64}$/.test(fresh))
                throw new DemoError("Invalid demo session.", 503);
            headers.set("Set-Cookie", `${DEMO_COOKIE}=${fresh}; Path=/api/demo; HttpOnly; SameSite=Strict; Max-Age=${DEMO_SESSION_SECONDS}${config.storefrontOrigin.startsWith("https:") ? "; Secure" : ""}`);
        }
        if (upstream.ok && path === "/session" && request.method === "DELETE")
            headers.set("Set-Cookie", `${DEMO_COOKIE}=; Path=/api/demo; HttpOnly; SameSite=Strict; Max-Age=0${config.storefrontOrigin.startsWith("https:") ? "; Secure" : ""}`);
        if (upstream.status === 429)
            headers.set("Retry-After", upstream.headers.get("retry-after") ?? "60");
        return demoJson(output, upstream.status, headers);
    }
    catch (error) {
        return demoJson({ error: error instanceof DemoError ? error.message : "Demo service unavailable. Please try again later." }, error instanceof DemoError ? error.status : 503);
    }
}
