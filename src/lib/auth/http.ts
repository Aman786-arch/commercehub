import { normalizeEmail, publicCustomer, sameOriginMutation, validPassword, type AuthEnvironment } from "./policy";
import type { Consume } from "./factory";

type Dependencies = {
  config: () => AuthEnvironment;
  handler: (request: Request) => Promise<Response>;
  consume: Consume;
};
const registrationMessage = "If this email can be registered, your account is ready. Please sign in.";

function json(body: unknown, status = 200, headers?: HeadersInit) {
  const response = Response.json(body, { status, headers });
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Vary", "Cookie, Origin");
  response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
}

async function limitedBody(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get("content-length")) > 8192) throw new Error("Body too large");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Missing body");
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 8192) { await reader.cancel(); throw new Error("Body too large"); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const body: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid body");
  return body as Record<string, unknown>;
}

export async function handleCustomerAuth(request: Request, deps: Dependencies): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/^\/api\/auth\//, "");
  const readSession = request.method === "GET" && path === "get-session";
  const mutation = request.method === "POST" && ["sign-up/email", "sign-in/email", "sign-out"].includes(path);
  if (!readSession && !mutation) return json({ error: "Not found." }, 404);
  try {
    const config = deps.config();
    if (mutation && !sameOriginMutation(request, config.origin)) return json({ error: "Request rejected." }, 403);
    if (readSession && ((request.headers.has("origin") && request.headers.get("origin") !== config.origin) || request.headers.get("sec-fetch-site") === "cross-site")) {
      return json({ error: "Request rejected." }, 403);
    }

    let body: Record<string, unknown> | undefined;
    if (mutation) {
      try { body = await limitedBody(request); } catch { return json({ error: "Invalid request." }, 400); }
    }
    if (path === "sign-in/email" || path === "sign-up/email") {
      const email = normalizeEmail(body?.email);
      const signingUp = path === "sign-up/email";
      if (!email || !validPassword(body?.password)) {
        return json({ error: signingUp ? "Enter a valid email and a password of 15–128 characters." : "Invalid email or password." }, signingUp ? 400 : 401);
      }
      const name = typeof body?.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
      if (signingUp && (!name || name.length > 100 || /[\x00-\x1f\x7f]/.test(name))) return json({ error: "Enter a name of 1–100 characters." }, 400);
      // Unknown and existing addresses get the same persistent throttle.
      const limit = await deps.consume(`customer:${path}:${email}`, { window: 900, max: 5 });
      if (!limit.allowed) return json({ error: "Too many attempts. Please try again later." }, 429, { "Retry-After": String(limit.retryAfter ?? 900) });
      body = signingUp ? { name, email, password: body!.password } : { email, password: body!.password, rememberMe: false };
    }

    const headers = new Headers(request.headers);
    headers.delete("content-length");
    headers.delete("authorization");
    const forwarded = new Request(`${config.origin}/api/auth/${path}${readSession ? "?disableCookieCache=true&disableRefresh=true" : ""}`, {
      method: request.method, headers, ...(mutation ? { body: JSON.stringify(body) } : {}),
    });
    const result = await deps.handler(forwarded);
    if (result.status === 429) return json({ error: "Too many attempts. Please try again later." }, 429, {
      "Retry-After": result.headers.get("retry-after") ?? result.headers.get("x-retry-after") ?? "60",
    });
    if (result.status >= 500) return json({ error: "Authentication is temporarily unavailable." }, 503);
    if (!result.ok) return json({ error: path === "sign-in/email" ? "Invalid email or password." : "Unable to complete this request." }, path === "sign-in/email" ? 401 : 400);
    const outputHeaders = new Headers();
    for (const cookie of result.headers.getSetCookie()) outputHeaders.append("Set-Cookie", cookie);
    if (readSession) {
      const session = await result.json();
      return json(session?.user ? { user: publicCustomer(session.user) } : null, 200, outputHeaders);
    }
    // Never send a session token, password hash, or synthetic registration user to JS.
    return json(path === "sign-up/email" ? { message: registrationMessage } : { ok: true }, 200, outputHeaders);
  } catch {
    return json({ error: "Authentication is temporarily unavailable." }, 503);
  }
}
