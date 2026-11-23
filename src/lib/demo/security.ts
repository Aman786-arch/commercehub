import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
export class DemoError extends Error {
    constructor(message: string, public status = 400) { super(message); }
}
export const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const digest = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");
export function mac(secret: string, value: string) { return createHmac("sha256", secret).update(value).digest("hex"); }
export function equal(a: string, b: string) { return /^[a-f0-9]{64}$/.test(a) && /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex")); }
export function signature(secret: string, method: string, path: string, body: Uint8Array, headers: Headers) {
    return mac(secret, JSON.stringify(["commercehub-demo-v1", method, path, headers.get("x-demo-time"), headers.get("x-demo-nonce"), headers.get("x-demo-origin"), headers.get("x-demo-session") ?? "", headers.get("x-demo-csrf") ?? "", digest(body)]));
}
export function signedHeaders(secret: string, origin: string, method: string, path: string, body: Uint8Array, token = "", csrf = "") {
    const headers = new Headers({ "Content-Type": "application/json", "x-demo-time": String(Date.now()), "x-demo-nonce": randomUUID(), "x-demo-origin": origin, "x-demo-session": token, "x-demo-csrf": csrf });
    headers.set("x-demo-signature", signature(secret, method, path, body, headers));
    return headers;
}
export async function boundedBody(request: Request | Response, max = 8192) {
    if (Number(request.headers.get("content-length")) > max)
        throw new DemoError("Request too large.", 413);
    const reader = request.body?.getReader();
    if (!reader)
        return new Uint8Array();
    let size = 0;
    const chunks: Uint8Array[] = [];
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done)
                break;
            size += value.length;
            if (size > max) {
                await reader.cancel();
                throw new DemoError("Request too large.", 413);
            }
            chunks.push(value);
        }
        return Buffer.concat(chunks);
    }
    finally {
        reader.releaseLock();
    }
}
export function objectBody(raw: Uint8Array, keys: string[]) {
    let v: unknown;
    try {
        v = JSON.parse(Buffer.from(raw).toString("utf8"));
    }
    catch {
        throw new DemoError("Invalid request.");
    }
    if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).some(k => !keys.includes(k)))
        throw new DemoError("Invalid request.");
    return v as Record<string, unknown>;
}
export function demoJson(value: unknown, status = 200, headers?: HeadersInit) {
    const h = new Headers(headers);
    h.set("Cache-Control", "private, no-store");
    h.set("Vary", "Cookie, Origin");
    h.set("X-Content-Type-Options", "nosniff");
    return Response.json(value, { status, headers: h });
}
