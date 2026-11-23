import { isUuid } from "@/lib/cart/policy";
import { productionTarget, publicDeployment } from "@/lib/deployment-policy";

export type AdminRole = "OWNER" | "CATALOG" | "OPERATIONS" | "SUPPORT";
export type AdminAction = "overview" | "products" | "catalog-write" | "inventory-write" | "orders" | "fulfill" | "customers" | "audit";
export type AdminActor = { id: string; role: AdminRole };
export class AdminError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export function canAdmin(role: string, action: AdminAction) {
  if (role === "OWNER") return true;
  if (!["CATALOG", "OPERATIONS", "SUPPORT"].includes(role)) return false;
  if (action === "overview" || action === "products") return true;
  if (["catalog-write", "inventory-write"].includes(action)) return role === "CATALOG";
  if (action === "fulfill") return role === "OPERATIONS";
  return ["orders", "customers"].includes(action) && ["OPERATIONS", "SUPPORT"].includes(role);
}
export function requireAdmin(actor: AdminActor, action: AdminAction) {
  if (!canAdmin(actor.role, action)) throw new AdminError("You do not have permission for this action.", 403);
}
export function assertAdminRuntime(env: NodeJS.ProcessEnv) {
  if (env.COMMERCEHUB_ADMIN_ENABLED !== "true" || Object.keys(env).some(k => /^DEMO_/i.test(k) && env[k]))
    throw new AdminError("Administration is not enabled on this service.", 503);
  if (publicDeployment(env)) return productionTarget(env).database;
  let url: URL; try { url = new URL(env.DATABASE_URL ?? ""); } catch { throw new AdminError("Administration is unavailable.", 503); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.pathname !== "/commercehub_dev") throw new AdminError("Administration requires the storefront database.", 503);
  return "commercehub_dev";
}
export function object(value: unknown, allowed: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(k => !allowed.includes(k))) throw new AdminError("Unexpected request fields.");
  return value as Record<string, unknown>;
}
export function text(value: unknown, label: string, max: number, optional = false): string {
  if (optional && value === undefined) return "";
  if (typeof value !== "string" || (!optional && !value.trim()) || value.trim().length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new AdminError(`Enter a valid ${label}.`);
  return value.trim();
}
export function id(value: unknown) { if (!isUuid(value)) throw new AdminError("Invalid identifier."); return value.toLowerCase(); }
export function integer(value: unknown, min: number, max: number, label: string) {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) throw new AdminError(`Enter a valid ${label}.`);
  return Number(value);
}
export function rupeesToPaise(value: unknown) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(value)) throw new AdminError("Enter an INR price with at most two decimal places.");
  const [whole, fraction = ""] = value.split(".");
  return integer(Number(whole) * 100 + Number(fraction.padEnd(2, "0")), 100, 2_147_483_647, "price of at least INR 1");
}
export function slug(value: unknown) {
  const result = text(value, "slug", 160);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(result) || result.startsWith("demo-")) throw new AdminError("Use a lowercase storefront slug with hyphens.");
  return result;
}
export function version(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value))) throw new AdminError("Refresh this record before editing.");
  return new Date(value);
}
// Preserve the optimistic revision even when two saves share a clock millisecond.
export function nextCatalogRevision(previous: Date, now = Date.now()) {
  return new Date(Math.max(now, previous.getTime() + 1));
}
export function listQuery(params: URLSearchParams) {
  if ([...params.keys()].some(k => !["page", "q", "status", "from", "to"].includes(k) || params.getAll(k).length !== 1)) throw new AdminError("Invalid filters.");
  const page = params.get("page") ?? "1";
  if (!/^[1-9]\d{0,4}$/.test(page)) throw new AdminError("Invalid page.");
  const q = text(params.get("q") ?? "", "search", 100, true);
  const status = params.get("status") ?? "";
  if (status && !["DRAFT", "ACTIVE", "ARCHIVED", "PENDING_PAYMENT", "PAID", "FULFILLED", "CANCELLED"].includes(status)) throw new AdminError("Invalid status.");
  const date = (key: string) => { const v = params.get(key); if (!v) return undefined; if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) throw new AdminError("Invalid date."); return new Date(v + "T00:00:00.000Z"); };
  const from = date("from"), until = date("to");
  if (from && until && from > until) throw new AdminError("Start date must precede end date.");
  const to = until ? new Date(until.getTime() + 86_400_000) : undefined;
  return { page: Number(page), take: 25, skip: (Number(page) - 1) * 25, q, status, from, to };
}
export function productInput(value: unknown) {
  const b = object(value, ["operationId", "updatedAt", "name", "slug", "description", "brand", "categoryId", "status", "variants", "images"]);
  if (!["DRAFT", "ACTIVE", "ARCHIVED"].includes(String(b.status))) throw new AdminError("Invalid publication status.");
  if (!Array.isArray(b.variants) || b.variants.length < 1 || b.variants.length > 30 || !Array.isArray(b.images) || b.images.length > 12) throw new AdminError("Provide 1–30 variants and at most 12 images.");
  const variants = b.variants.map(v => { const r = object(v, ["id", "sku", "name", "price", "compareAtPrice", "isActive"]); const sku = text(r.sku, "SKU", 100); if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(sku) || /^DEMO-/i.test(sku)) throw new AdminError("Invalid storefront SKU."); if (typeof r.isActive !== "boolean") throw new AdminError("Choose variant availability."); const priceMinor = rupeesToPaise(r.price); const compareAtPriceMinor = r.compareAtPrice === "" || r.compareAtPrice == null ? null : rupeesToPaise(r.compareAtPrice); if (compareAtPriceMinor !== null && compareAtPriceMinor <= priceMinor) throw new AdminError("Compare-at price must exceed the selling price."); return { ...(r.id ? { id: id(r.id) } : {}), sku, name: text(r.name, "variant name", 150), priceMinor, compareAtPriceMinor, isActive: r.isActive }; });
  if (new Set(variants.map(v => v.sku.toUpperCase())).size !== variants.length || new Set(variants.filter(v => v.id).map(v => v.id)).size !== variants.filter(v => v.id).length) throw new AdminError("Variant IDs and SKUs must be unique.");
  const images = b.images.map(v => { const r = object(v, ["url", "altText"]); const url = text(r.url, "image path", 250); if (!/^\/images\/[A-Za-z0-9][A-Za-z0-9/_-]*\.(?:png|jpe?g|webp|avif)$/i.test(url) || url.includes("//")) throw new AdminError("Choose an existing local image under /images/."); return { url, altText: text(r.altText, "image description", 300) }; });
  if (b.status === "ACTIVE" && (!images.length || !variants.some(v => v.isActive))) throw new AdminError("Publishing requires an image and an active INR variant.");
  return { operationId: id(b.operationId), updatedAt: b.updatedAt === undefined ? undefined : version(b.updatedAt), name: text(b.name, "product name", 200), slug: slug(b.slug), description: text(b.description, "description", 10000, true), brand: text(b.brand, "brand", 100, true), categoryId: id(b.categoryId), status: b.status as "DRAFT" | "ACTIVE" | "ARCHIVED", variants, images };
}
export function inventoryInput(value: unknown) {
  const b = object(value, ["operationId", "variantId", "delta", "expectedQuantity", "reason"]);
  const delta = integer(b.delta, -1_000_000, 1_000_000, "non-zero stock adjustment");
  if (!delta) throw new AdminError("Stock adjustment must be non-zero.");
  return { operationId: id(b.operationId), variantId: id(b.variantId), delta, expectedQuantity: integer(b.expectedQuantity, 0, 2_147_483_647, "current quantity"), reason: text(b.reason, "adjustment reason", 500) };
}
