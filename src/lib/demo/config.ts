import "server-only";
import { assertDemoStorefrontScope } from "./storefront-scope";
export function exactOrigin(value: string, local = false): string {
    const u = new URL(value);
    if (u.origin !== value || u.username || u.password || (u.protocol !== "https:" && !(local && u.protocol === "http:" && u.hostname === "127.0.0.1")))
        throw new Error("Invalid demo origin.");
    return u.origin;
}
export type DemoProxyConfig = {
    backendOrigin: string;
    storefrontOrigin: string;
    sharedSecret: string;
};
export function demoProxyConfig(env = process.env): DemoProxyConfig | null {
    assertDemoStorefrontScope(env);
    if (!env.DEMO_BACKEND_ORIGIN && !env.DEMO_SERVICE_SHARED_SECRET && !env.DEMO_STOREFRONT_ORIGIN)
        return null;
    if (!env.DEMO_BACKEND_ORIGIN || !env.DEMO_STOREFRONT_ORIGIN || (env.DEMO_SERVICE_SHARED_SECRET?.length ?? 0) < 48)
        throw new Error("Demo proxy configuration unavailable.");
    const local = env.NODE_ENV !== "production";
    const backendOrigin = exactOrigin(env.DEMO_BACKEND_ORIGIN, local), storefrontOrigin = exactOrigin(env.DEMO_STOREFRONT_ORIGIN, local);
    if (backendOrigin === storefrontOrigin)
        throw new Error("Demo service must be separate.");
    return { backendOrigin, storefrontOrigin, sharedSecret: env.DEMO_SERVICE_SHARED_SECRET! };
}
