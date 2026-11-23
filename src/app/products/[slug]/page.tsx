import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getPublicCatalog } from "@/lib/server/catalog";
import { PRODUCTION_ORIGIN } from "@/lib/deployment-policy";
import { CommerceShell } from "@/components/commerce-shell";
import { ProductDetails } from "@/components/product-details";
type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  await connection();
  const { slug } = await params;
  const catalog = await getPublicCatalog();
  const product = catalog.products.find(p => p.slug === slug);
  if (!product) return { title: "Product — CommerceHub", robots: { index: false, follow: false } };
  return { title: `${product.name} — CommerceHub`, description: product.description.slice(0, 160), alternates: { canonical: `${PRODUCTION_ORIGIN}/products/${encodeURIComponent(product.slug)}` }, openGraph: { title: product.name, description: product.description.slice(0, 160), images: [{ url: new URL(product.image, PRODUCTION_ORIGIN).href, alt: product.imageAlt }] } };
}
async function Product({ params }: Props) {
  await connection();
  const { slug } = await params;
  const catalog = await getPublicCatalog();
  if (catalog.status === "unavailable") return <section className="commerce-panel"><h1>Product details are temporarily unavailable.</h1><p role="alert">Please try again shortly.</p><Link href="/">Back to the collection</Link></section>;
  const product = catalog.products.find(p => p.slug === slug);
  if (!product) notFound();
  return <><nav aria-label="Breadcrumb" className="product-breadcrumb"><Link href="/">Collection</Link><span aria-hidden="true">/</span><span>{product.name}</span></nav><ProductDetails product={product} /></>;
}
export default function ProductPage(props: Props) { return <CommerceShell><Suspense fallback={<p className="commerce-loading" role="status">Loading product details…</p>}><Product {...props} /></Suspense></CommerceShell>; }
