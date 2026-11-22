import { sameOriginMutation, type AuthEnvironment, type PublicCustomer } from "@/lib/auth/policy";
import type { Consume } from "@/lib/auth/factory";
import { isUuid } from "@/lib/cart/policy";
import { checkoutInput, object, onlyKeys, OrderError } from "./policy";
import { cancelPendingOrder, checkoutData, createPendingOrder, ownedOrder, type OrderStore } from "./service";

export type OrderDependencies = { config: () => AuthEnvironment; customer: (headers: Headers) => Promise<(PublicCustomer & { sessionId: string }) | null>; consume: Consume; store: OrderStore };
function json(body: unknown, status = 200, extra?: HeadersInit) {
  const response = Response.json(body, { status, headers: extra });
  response.headers.set("Cache-Control", "private, no-store, max-age=0"); response.headers.set("Vary", "Cookie, Origin"); response.headers.set("X-Content-Type-Options", "nosniff"); return response;
}
async function readBody(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > 8192) throw new OrderError("Checkout request is too large.", 413);
  const reader = request.body?.getReader(); if (!reader) throw new OrderError("Invalid checkout request.");
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > 8192) { await reader.cancel(); throw new OrderError("Checkout request is too large.", 413); } chunks.push(part.value); }
  const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new OrderError("Invalid checkout request."); }
}
export async function handleOrders(request: Request, deps: OrderDependencies) {
  const url = new URL(request.url); const checkout = url.pathname === "/api/checkout";
  const listing = url.pathname === "/api/orders"; const id = url.pathname.match(/^\/api\/orders\/([^/]+)$/)?.[1];
  if (!checkout && !listing && !id) return json({ error: "Not found." }, 404);
  if (!["GET", "POST"].includes(request.method) || (listing && request.method !== "GET")) return json({ error: "Method not allowed." }, 405);
  try {
    const config = deps.config();
    if (request.method === "POST" && !sameOriginMutation(request, config.origin)) return json({ error: "Request rejected." }, 403);
    if (request.method === "GET" && ((request.headers.has("origin") && request.headers.get("origin") !== config.origin) || ["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? ""))) return json({ error: "Request rejected." }, 403);
    const user = await deps.customer(request.headers);
    if (!user) return json({ error: "Sign in required." }, 401);
    if (request.headers.get("x-checkout-session") !== user.sessionId) return json({ error: "Your session changed. Refresh this page before continuing." }, 409);
    if (id && !isUuid(id)) throw new OrderError("Order not found.", 404);
    if (request.method === "GET") {
      const limit = await deps.consume(`orders:read:${user.id}`, { window: 60, max: 120 });
      if (!limit.allowed) return json({ error: "Please wait before loading orders again." }, 429, { "Retry-After": String(limit.retryAfter ?? 60) });
      if (checkout) return json(await checkoutData(deps.store, user.id, user.email));
      if (id) return json({ order: await ownedOrder(deps.store, user.id, id) });
      const cursor = url.searchParams.get("cursor") ?? undefined;
      if (cursor && !isUuid(cursor)) throw new OrderError("Order page not found.", 404);
      return json(await deps.store.history(user.id, cursor));
    }
    const network = await deps.consume(`orders:network:${config.trustedIpHeader ? request.headers.get(config.trustedIpHeader) ?? "shared" : "shared"}`, { window: 60, max: 60 });
    const owner = await deps.consume(`orders:write:${user.id}`, { window: 60, max: 10 });
    if (!network.allowed || !owner.allowed) return json({ error: "Please wait before submitting another order request." }, 429, { "Retry-After": String(network.retryAfter ?? owner.retryAfter ?? 60) });
    const body = await readBody(request);
    if (checkout) return json({ order: await createPendingOrder(deps.store, user.id, checkoutInput(body)) });
    const action = object(body); onlyKeys(action, ["action"]);
    if (action.action !== "cancel") throw new OrderError("Only pending-order cancellation is available.");
    return json({ order: await cancelPendingOrder(deps.store, user.id, id!) });
  } catch (error) {
    if (error instanceof OrderError) return json({ error: error.message, ...(error.existingOrderId ? { existingOrderId: error.existingOrderId } : {}) }, error.status);
    return json({ error: "Checkout and orders are temporarily unavailable. Please try again shortly." }, 503);
  }
}
