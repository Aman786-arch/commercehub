import { COMMERCE_CURRENCY } from "./commerce-currency";
import type { CatalogDTO, VariantDTO } from "../types/catalog";
import { publicDeployment, livePurchasingEnabled } from "./deployment-policy";
import { approvedPortfolioPrice } from "./portfolio-catalog";

// Presentation art only: category identities, names, and membership come from SQL.
const categoryArt: Record<string, { image: string; alt: string }> = {
  "home-living": { image: "/images/home.jpg", alt: "Minimal lamp against a sage wall" },
  "style-essentials": { image: "/images/fashion.jpg", alt: "Contemporary everyday style" },
  "tech-audio": { image: "/images/tech.jpg", alt: "Everyday technology and audio" },
  "outdoor-travel": { image: "/images/outdoors.jpg", alt: "A forest beneath a mountain range" },
};
const placeholder = "/images/product-placeholder.svg";

export interface CatalogRows {
  categories: { id: string; slug: string; name: string; description: string | null }[];
  products: { id: string; slug: string; name: string; description: string | null; brand: string | null;
    categoryId: string; status: string; createdAt: Date }[];
  images: { id: string; productId: string; url: string; altText: string; position: number }[];
  variants: { id: string; productId: string; sku: string; name: string; priceMinor: number;
    compareAtPriceMinor: number | null; currency: string; isActive: boolean }[];
  inventory: { variantId: string; quantity: number }[];
  // Server-supplied immutable staff publication snapshots, never request input.
  managedVariants?: { id: string; productId: string; sku: string; name: string; priceMinor: number; compareAtPriceMinor: number | null; currency: string; isActive: boolean }[];
}

function localImage(url: string): string {
  return /^\/(?!\/)/.test(url) ? url : placeholder;
}

export function mapCatalog(rows: CatalogRows): CatalogDTO {
  const products: CatalogDTO["products"] = [];
  for (const row of rows.products) {
    if (row.status !== "ACTIVE" || !rows.categories.some((category) => category.id === row.categoryId)) continue;
    const deployed = publicDeployment(process.env);
    const portfolio = deployed && !livePurchasingEnabled(process.env);
    const variants: VariantDTO[] = rows.variants.filter((variant) => variant.productId === row.id && variant.isActive && variant.currency === COMMERCE_CURRENCY && (!deployed || approvedPortfolioPrice(variant) || rows.managedVariants?.some(v => v.id === variant.id && v.productId === row.id && v.sku === variant.sku && v.name === variant.name && v.priceMinor === variant.priceMinor && v.compareAtPriceMinor === variant.compareAtPriceMinor && v.currency === variant.currency && v.isActive === variant.isActive)))
      .map((variant) => ({ id: variant.id, sku: variant.sku, name: variant.name,
        priceMinor: variant.priceMinor, compareAtPriceMinor: variant.compareAtPriceMinor,
        currency: variant.currency, stock: portfolio ? 0 : rows.inventory.find((item) => item.variantId === variant.id)?.quantity ?? 0,
        inventoryStatus: (rows.inventory.find((item) => item.variantId === variant.id)?.quantity ?? 0) > 0 ? "in-stock" : "out-of-stock",
      }));
    for (const variant of variants) {
      if (!Number.isSafeInteger(variant.priceMinor) || variant.priceMinor < 0 || !/^[A-Z]{3}$/.test(variant.currency) ||
          !Number.isInteger(variant.stock) || variant.stock < 0 || (variant.compareAtPriceMinor !== null &&
          (!Number.isSafeInteger(variant.compareAtPriceMinor) || variant.compareAtPriceMinor < variant.priceMinor))) {
        throw new Error("Invalid public catalog amount or stock.");
      }
    }
    // Default first, then deterministic SKU ordering; prefer available variants.
    variants.sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0) ||
      Number(b.name === "Default") - Number(a.name === "Default") || a.sku.localeCompare(b.sku));
    const selected = variants[0];
    if (!selected) continue; // Do not invent a price for an incomplete product.
    const images = rows.images.filter((image) => image.productId === row.id)
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
      .map((image) => ({ id: image.id, url: localImage(image.url), altText: image.altText, position: image.position }));
    products.push({ id: row.id, slug: row.slug, name: row.name, description: row.description ?? "",
      brand: row.brand ?? "", category: row.categoryId, createdAt: row.createdAt.toISOString(), images, variants,
      image: images[0]?.url ?? placeholder, imageAlt: images[0]?.altText ?? "Product image unavailable",
      variantId: selected.id, priceMinor: selected.priceMinor, originalPriceMinor: selected.compareAtPriceMinor,
      currency: selected.currency, stock: selected.stock,
      inventoryStatus: selected.inventoryStatus, purchaseDisabled: portfolio,
      ...(selected.compareAtPriceMinor !== null && selected.compareAtPriceMinor > selected.priceMinor ? { badge: "On sale" as const } : {}),
    });
  }
  const categories = rows.categories.filter((category) => products.some((product) => product.category === category.id))
    .map((category) => ({ id: category.id, slug: category.slug, name: category.name,
      description: category.description ?? "", ...(categoryArt[category.slug] ?? {
        image: products.find((product) => product.category === category.id)!.image, alt: category.name,
      }),
    }));
  return { status: products.length ? "ready" : "empty", products, categories };
}

/** Expected connection/query failures produce an explicit state, never mock data. */
export async function loadCatalog(read: () => Promise<CatalogRows>): Promise<CatalogDTO> {
  try { return mapCatalog(await read()); } catch {
    return { status: "unavailable", categories: [], products: [] };
  }
}
