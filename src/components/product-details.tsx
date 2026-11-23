"use client";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import type { ProductDTO } from "@/types/catalog";
import { formatPrice, selectVariant, stockMessage } from "@/lib/catalog";
import { useCart } from "./cart-provider";
import { Icon } from "./icon";
import { DEMO_CHECKOUT_URL } from "@/lib/demo-link";
export function ProductDetails({ product }: { product: ProductDTO }) {
  const [selected, setSelected] = useState(product), [busy, setBusy] = useState(false), [notice, setNotice] = useState("");
  const { ready, mutate } = useCart();
  async function add() {
    if (busy || !ready) return; setBusy(true); setNotice("");
    try { const ok = await mutate({ type: "add", variantId: selected.variantId, quantity: 1 }); setNotice(ok ? "Added to your bag." : "Your bag could not be updated. Open it to review the latest availability."); }
    catch { setNotice("Your bag could not be updated. Please try again."); } finally { setBusy(false); }
  }
  return <article className="product-detail product-page-detail"><section aria-label="Product photographs"><div className="detail-image"><Image src={selected.image} alt={selected.imageAlt} fill sizes="(max-width:700px) 90vw, 48vw" priority /></div>{selected.images.length > 1 && <div className="detail-thumbnails">{selected.images.map(i => <button key={i.id} aria-label={"View " + i.altText} aria-pressed={selected.image === i.url} onClick={() => setSelected({ ...selected, image: i.url, imageAlt: i.altText })}><Image src={i.url} alt="" width={72} height={72} /></button>)}</div>}</section><section className="detail-copy"><p className="eyebrow">{selected.brand}</p><h1>{selected.name}</h1><p className="detail-price">{formatPrice(selected.priceMinor, selected.currency)} {selected.originalPriceMinor !== null && selected.originalPriceMinor > selected.priceMinor && <del>{formatPrice(selected.originalPriceMinor, selected.currency)}</del>}</p><p>{selected.description}</p><label className="variant-control">Choose an option<select value={selected.variantId} onChange={e => { setSelected(selectVariant(selected, e.target.value)); setNotice(""); }}>{selected.variants.map(v => <option key={v.id} value={v.id}>{v.name} — {formatPrice(v.priceMinor, v.currency)}{(v.inventoryStatus ?? (v.stock ? "in-stock" : "out-of-stock")) === "out-of-stock" ? " · out of stock" : ""}</option>)}</select></label><p className="detail-note">{stockMessage(selected)} · {selected.currency} pricing</p><button className="button button-dark" disabled={selected.purchaseDisabled || !ready || busy || !selected.stock} onClick={() => void add()}>{selected.purchaseDisabled ? "Purchases disabled" : busy ? "Adding…" : selected.stock ? "Add to bag" : "Out of stock"}<Icon name="bag" /></button><p role="status" className="product-page-notice">{notice}</p><Link href="/cart" className="text-link">View your bag <Icon name="arrow" /></Link><p className="detail-note">The portfolio storefront does not accept purchases. <a href={DEMO_CHECKOUT_URL}>Try the separate INR Test Mode checkout</a>.</p></section></article>;
}
