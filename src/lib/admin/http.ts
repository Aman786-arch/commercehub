import { AdminError, id, integer, inventoryInput, listQuery, object, productInput, slug, text, version } from "./policy";
import type { PublicCustomer } from "@/lib/auth/policy";
import { sameOriginMutation } from "@/lib/auth/policy";
import type { AdminRepository } from "./repository";

export type AdminDependencies = {
  config: () => { origin: string }; customer: (headers: Headers) => Promise<(PublicCustomer & { adminSessionId: string }) | null>;
  repository: () => AdminRepository; consume: (userId: string) => Promise<boolean>;
  validateImages: (images: { url: string }[]) => Promise<void>; assets: () => Promise<string[]>;
};
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers: {
  "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie, Origin", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
} });
async function body(request: Request) {
  const reader = request.body?.getReader();
  if (!reader || Number(request.headers.get("content-length")) > 65536) throw new AdminError("Invalid or oversized request.", 413);
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) { const next = await reader.read(); if (next.done) break; size += next.value.length; if (size > 65536) { await reader.cancel(); throw new AdminError("Request too large.", 413); } chunks.push(next.value); }
  const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown; } catch { throw new AdminError("Invalid JSON request."); }
}
export async function handleAdmin(request: Request, path: string[], deps: AdminDependencies) {
  try {
    if (!["GET", "POST", "PATCH"].includes(request.method)) return reply({ error: "Method not allowed." }, 405);
    const { origin } = deps.config();
    if ((request.headers.get("host") ?? new URL(request.url).host) !== new URL(origin).host) throw new AdminError("Request rejected.", 403);
    if (request.method !== "GET" ? !sameOriginMutation(request, origin) : (request.headers.has("origin") && request.headers.get("origin") !== origin) || ["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "")) throw new AdminError("Request rejected.", 403);
    const user = await deps.customer(request.headers);
    if (!user) throw new AdminError("Sign in required.", 401);
    if (!user.emailVerified) throw new AdminError("Verified staff account required.", 403);
    if (request.method !== "GET" && request.headers.get("x-admin-session") !== user.adminSessionId) throw new AdminError("Your session changed. Refresh administration before saving.", 409);
    const repo = deps.repository();
    const [resource, rawId] = path;
    if (path.length > 2 || !resource) throw new AdminError("Not found.", 404);
    const resourceId = rawId ? id(rawId) : undefined;
    if (request.method === "GET") {
      const f = listQuery(new URL(request.url).searchParams);
      if (!rawId) {
        if (resource === "session") return reply(await repo.session(user.id));
        if (resource === "overview") return reply(await repo.overview(user.id));
        if (resource === "products") return reply(await repo.products(user.id, f));
        if (resource === "categories") return reply(await repo.categories(user.id, f));
        if (resource === "orders") return reply(await repo.orders(user.id, f));
        if (resource === "customers") return reply(await repo.customers(user.id, f));
        if (resource === "audit") return reply(await repo.audit(user.id, f));
        if (resource === "assets") { await repo.read(user.id, "products", async () => null); return reply({ images: await deps.assets() }); }
      }
      if (resourceId && resource === "products") return reply(await repo.product(user.id, resourceId));
      if (resourceId && resource === "orders") return reply(await repo.order(user.id, resourceId));
      if (resourceId && resource === "customers") return reply(await repo.orders(user.id, f, resourceId));
      throw new AdminError("Not found.", 404);
    }
    if (new URL(request.url).search) throw new AdminError("Mutation query parameters are not allowed.");
    // Role check precedes throttling, filesystem work and mutation parsing.
    const permission = resource === "products" || resource === "categories" ? "catalog-write" : resource === "inventory" ? "inventory-write" : resource === "orders" ? "fulfill" : null;
    if (!permission) throw new AdminError("Not found.", 404);
    await repo.read(user.id, permission, async () => null);
    if (!await deps.consume(user.id)) throw new AdminError("Too many changes. Please wait and retry.", 429);
    const value = await body(request);
    if (resource === "products" && ((request.method === "POST" && !rawId) || (request.method === "PATCH" && resourceId))) {
      const input = productInput(value);
      await deps.validateImages(input.images);
      return reply(await repo.saveProduct(user.id, resourceId ?? input.operationId, input, request.method === "POST"));
    }
    if (resource === "categories" && ((request.method === "POST" && !rawId) || (request.method === "PATCH" && resourceId))) {
      const b = object(value, ["operationId", "name", "slug", "description", "updatedAt"]);
      const input = { operationId: id(b.operationId), name: text(b.name, "category name", 100), slug: slug(b.slug), description: text(b.description, "category description", 10000, true), updatedAt: b.updatedAt === undefined ? undefined : version(b.updatedAt) };
      return reply(await repo.saveCategory(user.id, resourceId ?? input.operationId, input, request.method === "POST"));
    }
    if (resource === "inventory" && !rawId && request.method === "POST") return reply(await repo.adjustInventory(user.id, inventoryInput(value)));
    if (resource === "orders" && resourceId && request.method === "PATCH") {
      const b = object(value, ["operationId", "action", "version"]);
      if (b.action !== "fulfill") throw new AdminError("Only verified paid orders can transition to fulfilled.");
      return reply(await repo.fulfill(user.id, resourceId, id(b.operationId), integer(b.version, 0, 2_147_483_646, "order version")));
    }
    throw new AdminError("Not found.", 404);
  } catch (error) {
    if (error instanceof AdminError) return reply({ error: error.message }, error.status);
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (["P2002", "P2025", "P2034"].includes(code)) return reply({ error: "Record changed or conflicts with an existing SKU or slug. Refresh and review." }, 409);
    return reply({ error: "Administration is unavailable. No unconfirmed change should be retried with a new operation ID." }, 503);
  }
}
