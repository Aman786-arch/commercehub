import type { CatalogRows } from "@/lib/catalog-mapper";
/** JSONB object key order is not significant. Only exact audited public fields qualify. */
export function managedPublicationVariants(rows: Pick<CatalogRows, "products" | "images" | "variants">, approvals: { resourceId: string; after: unknown }[]) {
  const result: CatalogRows["variants"] = [];
  for (const approval of approvals) {
    const current = rows.products.find(p => p.id === approval.resourceId);
    if (!current || !approval.after || typeof approval.after !== "object") continue;
    const snapshot = approval.after as Record<string, unknown>;
    if (snapshot.id !== current.id || snapshot.status !== "ACTIVE" || ["name", "slug", "brand", "description", "categoryId"].some(k => snapshot[k] !== current[k as keyof typeof current])) continue;
    const images = rows.images.filter(i => i.productId === current.id).sort((a, b) => a.position - b.position);
    if (!Array.isArray(snapshot.images) || snapshot.images.length !== images.length || !snapshot.images.every((image, index) => image && typeof image === "object" && ["url", "altText", "position"].every(k => image[k] === images[index][k as keyof typeof images[number]])) || !Array.isArray(snapshot.variants)) continue;
    for (const entry of snapshot.variants) {
      if (!entry || typeof entry !== "object") continue;
      const v = entry as Record<string, unknown>;
      const actual = rows.variants.find(item => item.id === v.id && item.productId === current.id);
      if (actual && ["sku", "name", "priceMinor", "compareAtPriceMinor", "currency", "isActive"].every(k => v[k] === actual[k as keyof typeof actual])) result.push(actual);
    }
  }
  return result;
}
