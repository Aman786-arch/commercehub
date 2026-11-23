"use client";
import Image from "next/image";
import Link from "next/link";
import { formatPrice } from "@/lib/catalog";
import type { ProductDTO } from "@/types/catalog";
import { Icon } from "./icon";

interface ProductCardProps {
  product: ProductDTO;
  saved: boolean;
  onSave: () => void;
  onAdd: () => void;
  onView: () => void;
  canAdd?: boolean;
}
export function ProductCard({ product, saved, onSave, onAdd, onView, canAdd = true }: ProductCardProps) {
  return <article className="product-card" data-product-id={product.id} data-product-slug={product.slug}>
    <div className="product-image-wrap">
      <button className="product-image-button" onClick={onView} aria-label={`View ${product.name}`}>
        <Image src={product.image} alt={product.imageAlt} fill sizes="(max-width: 600px) 46vw, (max-width: 1000px) 45vw, 23vw" />
      </button>
      {product.badge && <span className="product-badge badge-sale">{product.badge}</span>}
      <button className={`save-button ${saved ? "is-saved" : ""}`} onClick={onSave} aria-label={`${saved ? "Unsave" : "Save"} ${product.name}`} aria-pressed={saved}><Icon name="heart" /></button>
      {product.stock > 0 ? <button className="quick-add" onClick={onAdd} disabled={!canAdd} aria-label={`Add ${product.name} to bag`}><Icon name="plus" /><span>Add to bag</span></button> : <button className="quick-add" onClick={onView} aria-label={`View details for ${product.name}`}><span>View details</span><Icon name="arrow" /></button>}
    </div>
    <div className="product-info">
      <p className="product-brand">{product.brand}</p>
      <h3><button onClick={onView}>{product.name}</button></h3>
      <Link className="product-page-link" href={`/products/${encodeURIComponent(product.slug)}`}>Product details</Link>
      <div className="product-bottom"><p className="product-price">{formatPrice(product.priceMinor, product.currency)} {product.originalPriceMinor !== null && product.originalPriceMinor > product.priceMinor && <del>{formatPrice(product.originalPriceMinor, product.currency)}</del>}</p><span className="product-stock">{product.stock === 0 ? "Unavailable" : "In stock"}</span></div>
    </div>
  </article>;
}
