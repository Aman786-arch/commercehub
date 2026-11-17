"use client";
import Image from "next/image";
import { formatPrice } from "@/lib/catalog";
import type { ProductDTO } from "@/types/catalog";
import { Icon } from "./icon";

interface ProductCardProps {
  product: ProductDTO;
  saved: boolean;
  onSave: () => void;
  onAdd: () => void;
  onView: () => void;
}
export function ProductCard({ product, saved, onSave, onAdd, onView }: ProductCardProps) {
  return <article className="product-card" data-product-id={product.id} data-product-slug={product.slug}>
    <div className="product-image-wrap">
      <button className="product-image-button" onClick={onView} aria-label={`View ${product.name}`}>
        <Image src={product.image} alt={product.imageAlt} fill sizes="(max-width: 600px) 46vw, (max-width: 1000px) 45vw, 23vw" />
      </button>
      {product.badge && <span className="product-badge badge-sale">{product.badge}</span>}
      <button className={`save-button ${saved ? "is-saved" : ""}`} onClick={onSave} aria-label={`${saved ? "Unsave" : "Save"} ${product.name}`} aria-pressed={saved}><Icon name="heart" /></button>
      <button className="quick-add" onClick={onAdd} disabled={product.stock === 0} aria-label={product.stock > 0 ? `Add ${product.name} to bag` : `${product.name} is out of stock`}><Icon name="plus" /><span>{product.stock > 0 ? "Add to bag" : "Out of stock"}</span></button>
    </div>
    <div className="product-info">
      <p className="product-brand">{product.brand}</p>
      <h3><button onClick={onView}>{product.name}</button></h3>
      <div className="product-bottom"><p className="product-price">{formatPrice(product.priceMinor, product.currency)} {product.originalPriceMinor !== null && product.originalPriceMinor > product.priceMinor && <del>{formatPrice(product.originalPriceMinor, product.currency)}</del>}</p><span className="product-stock">{product.stock === 0 ? "Unavailable" : "In stock"}</span></div>
    </div>
  </article>;
}
