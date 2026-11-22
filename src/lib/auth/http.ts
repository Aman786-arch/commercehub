import { normalizeEmail, publicCustomer, sameOriginMutation, validPassword, type AuthEnvironment, type PublicCustomer } from "./policy";
import type { Consume } from "./factory";

type Dependencies = {
  config: () => AuthEnvironment;
  handler: (request: Request) => Promise<Response>;
  consume: Consume;
  customer?: (headers: Headers) => Promise<PublicCustomer | null>;
  resend?: (email: string) => Promise<{ allowed: boolean; retryAfter: number | null }>;
  requestSignInCode?: (email: string) => Promise<{ allowed: boolean; retryAfter: number | null }>;
  canSignInWithCode?: (email: string) => Promise<boolean>;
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
  const otpRequest = ["email-otp/send-verification-otp", "email-otp/verify-email"].includes(path);
  const codeRequest = path === "email-otp/request-sign-in";
  const codeLogin = path === "sign-in/email-otp";
  const mutation = request.method === "POST" && (["sign-up/email", "sign-in/email", "sign-out"].includes(path) || otpRequest || codeRequest || codeLogin);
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
    if (codeRequest || codeLogin) {
      const email = normalizeEmail(body?.email);
      if (!email) return json({ error: "Enter a valid email address." }, 400);
      const network = await deps.consume(`login-otp:requests:${config.trustedIpHeader ? request.headers.get(config.trustedIpHeader) ?? "shared" : "shared"}`, { window: 60, max: 30 });
      if (!network.allowed) return json({ error: "Too many attempts. Please try again later." }, 429, { "Retry-After": String(network.retryAfter ?? 60) });
      if (codeRequest) {
        if (!deps.requestSignInCode) throw new Error("Code login unavailable");
        const result = await deps.requestSignInCode(email);
        if (!result.allowed) return json({ error: "Please wait before requesting another code." }, 429, { "Retry-After": String(result.retryAfter ?? 60) });
        return json({ message: "If this email belongs to a verified account, a sign-in code will arrive shortly. Otherwise, sign in with your password to verify your email." });
      }
      const limit = await deps.consume(`login-otp:verify:${email}`, { window: 300, max: 5 });
      if (!limit.allowed) return json({ error: "Too many attempts. Please try again later." }, 429, { "Retry-After": String(limit.retryAfter ?? 300) });
      if (typeof body?.otp !== "string" || !/^\d{6}$/.test(body.otp) || !deps.canSignInWithCode || !await deps.canSignInWithCode(email)) return json({ error: "Invalid or expired sign-in code." }, 401);
      body = { email, otp: body.otp, rememberMe: false };
    }
    if (otpRequest) {
      if (!deps.customer || !deps.resend) throw new Error("Verification unavailable");
      const user = await deps.customer(request.headers);
      if (!user) return json({ error: "Sign in required." }, 401);
      if (path === "email-otp/send-verification-otp") {
        if (user.emailVerified) return json({ message: "Your email is already verified." });
        const result = await deps.resend(user.email);
        if (!result.allowed) return json({ error: "Please wait before requesting another code." }, 429, { "Retry-After": String(result.retryAfter ?? 60) });
        return json({ message: "A verification code has been sent. Check your email." });
      }
      const limit = await deps.consume(`otp:verify:${user.email}`, { window: 300, max: 5 });
      if (!limit.allowed) return json({ error: "Too many verification attempts. Please try again later." }, 429, { "Retry-After": String(limit.retryAfter ?? 300) });
      if (user.emailVerified || typeof body?.otp !== "string" || !/^\d{6}$/.test(body.otp)) return json({ error: "Invalid or expired verification code." }, 400);
      // Never authorize verification/resend for a caller-supplied email or user ID.
      body = { email: user.email, otp: body.otp };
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
    if (!result.ok) return json({ error: codeLogin ? "Invalid or expired sign-in code." : otpRequest ? "Invalid or expired verification code." : path === "sign-in/email" ? "Invalid email or password." : "Unable to complete this request." }, codeLogin || path === "sign-in/email" ? 401 : 400);
    const outputHeaders = new Headers();
    for (const cookie of result.headers.getSetCookie()) {
      // Better Auth 1.7.25 OTP login does not honor rememberMe. Preserve the
      // existing browser-session cookie policy without touching its signature
      // or HttpOnly/Secure/SameSite attributes. The server expiry is also capped.
      const sessionCookie = /^(?:__Secure-)?commercehub\.session=/.test(cookie);
      outputHeaders.append("Set-Cookie", codeLogin && sessionCookie ? cookie.replace(/;\s*(?:Max-Age|Expires)=[^;]*/gi, "") : cookie);
    }
    if (readSession) {
      const session = await result.json();
      return json(session?.user ? { user: publicCustomer(session.user), sessionId: session.session.id, expiresAt: new Date(session.session.expiresAt).toISOString() } : null, 200, outputHeaders);
    }
    // Never send a session token, password hash, or synthetic registration user to JS.
    return json(path === "sign-up/email" ? { message: registrationMessage } : { ok: true }, 200, outputHeaders);
  } catch {
    return json({ error: "Authentication is temporarily unavailable." }, 503);
  }
}
