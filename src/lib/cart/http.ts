import { sameOriginMutation, type AuthEnvironment, type PublicCustomer } from "@/lib/auth/policy";
import type { Consume } from "@/lib/auth/factory";
import type { CartDTO } from "@/types/cart";
import { CartError, inputItems, parseCartAction } from "./policy";
import { cartOperation, type CartStore } from "./service";

type Dependencies = {
  config: () => AuthEnvironment; customer: (headers: Headers) => Promise<(PublicCustomer & { cartSessionId: string }) | null>;
  consume: Consume; store: CartStore; preview: (items: ReturnType<typeof inputItems>) => Promise<CartDTO>;
};
function json(value: unknown, status = 200, headers?: HeadersInit) {
  const response = Response.json(value, { status, headers });
  response.headers.set("Cache-Control", "private, no-store, max-age=0"); response.headers.set("Vary", "Cookie, Origin"); response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
}
async function body(request: Request) {
  if (Number(request.headers.get("content-length")) > 16_384) throw new CartError("Bag request is too large.", 413);
  const reader = request.body?.getReader(); if (!reader) throw new CartError("Invalid bag request.");
  const chunks: Uint8Array[] = []; let length = 0;
  while (true) {
    const result = await reader.read(); if (result.done) break;
    length += result.value.length;
    if (length > 16_384) { await reader.cancel(); throw new CartError("Bag request is too large.", 413); }
    chunks.push(result.value);
  }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)) as unknown; } catch { throw new CartError("Invalid bag request."); }
}
export async function handleCart(request: Request, deps: Dependencies) {
  const preview = new URL(request.url).pathname === "/api/cart/preview";
  if (!["GET", "POST"].includes(request.method) || (preview && request.method !== "POST")) return json({ error: "Method not allowed." }, 405);
  try {
    const config = deps.config();
    if (request.method === "POST" && !sameOriginMutation(request, config.origin)) return json({ error: "Request rejected." }, 403);
    if (request.method === "GET" && ((request.headers.has("origin") && request.headers.get("origin") !== config.origin) || ["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? ""))) return json({ error: "Request rejected." }, 403);
    const user = preview ? null : await deps.customer(request.headers);
    if (!preview && !user) return json({ error: "Sign in required to access your saved bag." }, 401);
    // A delayed write from a prior sign-in must never affect the next account
    // on a shared browser. This header is a concurrency guard, not authorization.
    if (user && request.headers.get("x-cart-session") !== user.cartSessionId) return json({ error: "Your session changed. Refresh your bag and try again." }, 409);
    if (request.method === "GET") return json(await cartOperation(deps.store, user!.id));
    const ip = config.trustedIpHeader ? request.headers.get(config.trustedIpHeader) ?? "shared" : "shared";
    const network = await deps.consume(`cart:network:${ip}`, { window: 60, max: 180 });
    const owner = preview ? network : await deps.consume(`cart:write:${user!.id}`, { window: 60, max: 60 });
    if (!network.allowed || !owner.allowed) return json({ error: "Please wait before updating your bag again." }, 429, { "Retry-After": String(network.retryAfter ?? owner.retryAfter ?? 60) });
    const value = await body(request);
    if (preview) {
      if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => key !== "items")) throw new CartError("Invalid bag preview.");
      return json({ cart: await deps.preview(inputItems((value as { items?: unknown }).items)) });
    }
    return json(await cartOperation(deps.store, user!.id, parseCartAction(value)));
  } catch (error) {
    if (error instanceof CartError) return json({ error: error.message }, error.status);
    // Includes missing, not-yet-reviewed cart tables. Never fall back to a local
    // signed-in bag or expose Prisma, credentials, SQL or customer data.
    return json({ error: "Your bag is temporarily unavailable. Please try again shortly." }, 503);
  }
}
