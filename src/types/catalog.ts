/** Serializable public catalog contracts. No Prisma or server imports. */
export interface CategoryDTO {
  id: string;
  slug: string;
  name: string;
  description: string;
  image: string;
  alt: string;
}

export interface VariantDTO {
  id: string;
  sku: string;
  name: string;
  priceMinor: number;
  compareAtPriceMinor: number | null;
  currency: string;
  stock: number;
}

export interface ProductDTO {
  id: string;
  slug: string;
  name: string;
  description: string;
  brand: string;
  category: string;
  createdAt: string;
  image: string;
  imageAlt: string;
  images: { id: string; url: string; altText: string; position: number }[];
  variants: VariantDTO[];
  variantId: string;
  priceMinor: number;
  originalPriceMinor: number | null;
  currency: string;
  stock: number;
  badge?: "On sale";
}

export type CategoryFilter = string;
export interface CatalogDTO {
  status: "ready" | "empty" | "unavailable" | "loading";
  categories: CategoryDTO[];
  products: ProductDTO[];
}
