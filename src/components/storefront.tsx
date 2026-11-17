"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { bagTotals, filterProducts, formatPrice, selectVariant } from "@/lib/catalog";
import type { CatalogDTO, CategoryFilter, ProductDTO as Product } from "@/types/catalog";
import { Header } from "./header";
import { Hero } from "./hero";
import { Icon, type IconName } from "./icon";
import { ProductCard } from "./product-card";
import { Footer } from "./footer";
import { Modal } from "./modal";

const benefits: { icon: IconName; title: string; text: string }[] = [
  { icon: "leaf", title: "Thoughtfully selected", text: "Good design, in every detail" },
  { icon: "bag", title: "Something for every day", text: "Your world, all in one place" },
  { icon: "heart", title: "Find your favorites", text: "Keep a little inspiration close" },
  { icon: "shield", title: "Explore with confidence", text: "A transparent demo experience" },
];

const information: Record<string, string> = {
  "Your account": "You’re welcome to explore without an account. Account registration and sign-in are not available in this demo. Your bag and saved items stay here until you refresh or leave the page.",
  "Shipping & returns": "This is a demonstration storefront with an illustrative catalog. No orders can be placed, and no shipping or return services are connected. Delivery estimates and return policies will be added before the store launches.",
  "Frequently asked questions": "Can I shop here? You can browse, search, save favorites, and try the bag. Purchases are not available. Are these real offers? All product names, prices, colors, and descriptions are illustrative. Is my bag saved? It lasts for this page session and resets on refresh.",
  "Contact CommerceHub": "CommerceHub is currently a demo. Customer support and contact forms are not connected yet. No personal information is collected through this storefront.",
  Privacy: "This demo does not collect account, contact, or payment information. Search, saved items, and bag contents are held in browser memory for this page session. No analytics or tracking integrations have been added.",
  Terms: "CommerceHub is an illustrative storefront, not an active shop. Product details, prices, color swatches, and photography are for demonstration only. No purchases, payments, shipping commitments, or customer accounts are available.",
};

export function Storefront({ catalog }: { catalog: CatalogDTO }) {
  const { categories, products } = catalog;
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [sort, setSort] = useState("featured");
  const [saved, setSaved] = useState<string[]>([]);
  const [savedOnly, setSavedOnly] = useState(false);
  const [cart, setCart] = useState<Record<string, { product: Product; quantity: number }>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [selected, setSelected] = useState<Product | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function notify(message: string) {
    if (timer.current) clearTimeout(timer.current);
    setAnnouncement(message);
    timer.current = setTimeout(() => setAnnouncement(""), 3500);
  }
  function addToCart(product: Product) {
    const current = cart[product.variantId]?.quantity ?? 0;
    if (current >= product.stock) {
      notify(product.stock === 0 ? "This item is currently out of stock." : "You have reached the available stock for this item.");
      return;
    }
    setCart((previous) => ({ ...previous, [product.variantId]: {
      product, quantity: Math.min((previous[product.variantId]?.quantity ?? 0) + 1, product.stock),
    } }));
    notify(product.name + " added to your bag.");
  }
  function changeQuantity(variantId: string, amount: number) {
    setCart((previous) => {
      const next = { ...previous };
      const item = next[variantId];
      if (!item) return previous;
      const quantity = Math.min(item.quantity + amount, item.product.stock);
      if (quantity <= 0) delete next[variantId];
      else next[variantId] = { ...item, quantity };
      return next;
    });
  }
  function toggleSave(product: Product) {
    setSaved((previous) => previous.includes(product.id) ? previous.filter((id) => id !== product.id) : [...previous, product.id]);
    notify(saved.includes(product.id) ? `${product.name} removed from favorites.` : `${product.name} saved to favorites.`);
  }
  function selectCategory(next: CategoryFilter) { setCategory(next); setSavedOnly(false); }
  function resetFilters() { setCategory("all"); setQuery(""); setSavedOnly(false); setSort("featured"); }

  const search = query.trim().toLowerCase();
  const filtered = filterProducts(catalog, { query, category, savedOnly, saved, sort });
  const cartProducts = Object.values(cart);
  const cartCount = cartProducts.reduce((sum, item) => sum + item.quantity, 0);
  const subtotals = bagTotals(cartProducts);
  const currencies = [...new Set(products.map((product) => product.currency))].sort();
  const catalogMessage = catalog.status === "loading"
    ? { title: "Good things are on their way.", text: "Loading the collection..." }
    : catalog.status === "unavailable"
      ? { title: "Our collection is temporarily unavailable.", text: "We couldn't load the collection. Please try again shortly." }
      : catalog.status === "empty"
        ? { title: "Something good is taking shape.", text: "There are no published products to explore just yet. Please check back soon." }
        : null;

  return <>
    <Header categories={categories} query={query} onSearch={setQuery} onCategory={selectCategory} cartCount={cartCount} onCart={() => setCartOpen(true)} onAccount={() => setInfo("Your account")} onNewEdit={() => { resetFilters(); setSort("newest"); }} onSaved={() => { setSavedOnly(true); setCategory("all"); setQuery(""); document.getElementById("featured")?.scrollIntoView({ behavior: "smooth" }); }} />
    <main id="main">
      <Hero />
      <div className="container benefits">{benefits.map((benefit) => <div className="benefit" key={benefit.title}><Icon name={benefit.icon} /><div><h2>{benefit.title}</h2><p>{benefit.text}</p></div></div>)}</div>
      {categories.length > 0 && <section className="container section category-section" id="categories" aria-labelledby="category-title">
        <div className="section-heading"><div><p className="eyebrow">A WORLD OF GOOD FINDS</p><h2 id="category-title">Your everyday, covered.</h2></div><a className="text-link" href="#featured" onClick={resetFilters}>Explore everything <Icon name="arrow" /></a></div>
        <div className="category-grid">{categories.map((item, index) => <a key={item.id} className="category-card" href="#featured" onClick={() => { selectCategory(item.id); setQuery(""); }}><div className="category-image"><Image src={item.image} alt={item.alt} fill sizes="(max-width: 700px) 46vw, 24vw" /><span className="category-number">0{index + 1}</span></div><div className="category-copy"><div><h3>{item.name}</h3><p>{item.description}</p></div><span className="category-arrow"><Icon name="arrow" /></span></div></a>)}</div>
      </section>}
      <section className="featured-section section" id="featured" aria-labelledby="featured-title"><div className="container">
        <div className="section-heading"><div><p className="eyebrow">THE CONSIDERED COLLECTION</p><h2 id="featured-title">{savedOnly ? "Your good finds." : "Worth making room for."}</h2></div><p className="section-description">A few favorites. Plenty of possibility.</p></div>
        <div className="product-toolbar"><div className="filter-tabs" role="group" aria-label="Filter products by category"><button aria-pressed={category === "all" && !savedOnly} onClick={() => { setCategory("all"); setSavedOnly(false); }}>All finds</button>{categories.map((item) => <button key={item.id} aria-pressed={category === item.id && !savedOnly} onClick={() => selectCategory(item.id)}>{item.name}</button>)}<button aria-pressed={savedOnly} onClick={() => setSavedOnly(!savedOnly)}><Icon name="heart" /> Saved{saved.length > 0 ? ` (${saved.length})` : ""}</button></div><div className="sort-control"><label htmlFor="product-sort">Sort by:</label><select id="product-sort" value={sort} onChange={(event) => setSort(event.target.value)}><option value="featured">Featured</option><option value="newest">New arrivals</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option></select></div></div>
        <p className="result-count" role="status">{filtered.length} considered {filtered.length === 1 ? "find" : "finds"}{query.trim() && <> for “{query.trim()}”</>}{(search || savedOnly || category !== "all") && <button onClick={resetFilters}>Clear filters</button>}</p>
        {filtered.length ? <div className="product-grid">{filtered.map((product) => <ProductCard key={product.id} product={product} saved={saved.includes(product.id)} onSave={() => toggleSave(product)} onAdd={() => addToCart(product)} onView={() => setSelected(product)} />)}</div> : <div className="empty-state" role={catalog.status === "unavailable" ? "alert" : "status"}><Icon name={savedOnly ? "heart" : "search"} width="32" height="32" /><h3>{catalogMessage?.title ?? (savedOnly ? "Keep your favorites close." : "A fresh start?")}</h3><p>{catalogMessage?.text ?? (savedOnly ? "Tap the heart on any product to save it here." : "No finds match these filters. Try another search or explore the full collection.")}</p>{catalog.status === "ready" && <button className="button button-dark" onClick={resetFilters}>Explore all finds <Icon name="arrow" /></button>}{catalog.status === "unavailable" && <button className="button button-dark" onClick={() => window.location.reload()}>Try again <Icon name="return" /></button>}</div>}
        <p className="catalog-note">An illustrative collection. Prices reflect stored currencies. Purchases are not available.</p>
      </div></section>
      <section className="container editorial" id="our-edit" aria-labelledby="edit-title"><div className="editorial-symbol" aria-hidden="true">c<span>h.</span></div><div><p className="eyebrow">A LITTLE MORE INTENTION</p><h2 id="edit-title">Less ordinary.<br />More <em>you.</em></h2></div><div className="editorial-copy"><p>We believe the things you surround yourself with should make the everyday feel a little better. Useful, beautiful, and always full of possibility.</p><a className="text-link" href="#categories">Find your kind of good <Icon name="arrow" /></a></div></section>
    </main>
    <Footer onInfo={setInfo} currencies={currencies} />
    <div role="status" aria-live="polite" aria-atomic="true" className={`toast ${announcement ? "toast-visible" : ""}`}>{announcement && <><Icon name="check" /><span>{announcement}</span></>}</div>
    {info && <Modal title={info} onClose={() => setInfo(null)}><div className="info-content"><span className="demo-label">COMMERCEHUB DEMO</span><p>{information[info]}</p><button className="button button-dark" onClick={() => setInfo(null)}>Keep exploring <Icon name="arrow" /></button></div></Modal>}
    {selected && <Modal title="A closer look" wide onClose={() => setSelected(null)}>
      <div className="product-detail">
        <div><div className="detail-image"><Image src={selected.image} alt={selected.imageAlt} fill sizes="(max-width: 700px) 85vw, 350px" /></div>
          {selected.images.length > 1 && <div className="detail-thumbnails">{selected.images.map((image) => <button key={image.id} onClick={() => setSelected({ ...selected, image: image.url, imageAlt: image.altText })} aria-label={image.altText}><Image src={image.url} alt="" width={56} height={56} /></button>)}</div>}
        </div>
        <div className="detail-copy">
          <p className="eyebrow">{selected.brand}</p><h3>{selected.name}</h3>
          <p className="detail-price">{formatPrice(selected.priceMinor, selected.currency)} {selected.originalPriceMinor !== null && selected.originalPriceMinor > selected.priceMinor && <del>{formatPrice(selected.originalPriceMinor, selected.currency)}</del>}</p>
          <p>{selected.description}</p>
          {selected.variants.length > 1 && <label className="variant-control">Option<select value={selected.variantId} onChange={(event) => setSelected(selectVariant(selected, event.target.value))}>{selected.variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.name} — {formatPrice(variant.priceMinor, variant.currency)}{variant.stock === 0 ? " (out of stock)" : ""}</option>)}</select></label>}
          <p className="detail-note">{selected.currency} pricing · {selected.stock > 0 ? selected.stock + " available" : "Out of stock"} · Demo checkout unavailable.</p>
          <button className="button button-dark" disabled={selected.stock === 0} onClick={() => { addToCart(selected); setSelected(null); }}>{selected.stock > 0 ? "Add to bag" : "Out of stock"} <Icon name="plus" /></button>
          <button className="text-link" onClick={() => toggleSave(selected)}><Icon name="heart" />{saved.includes(selected.id) ? "Remove from favorites" : "Save for inspiration"}</button>
        </div>
      </div>
    </Modal>}
    {cartOpen && <Modal title={"Your bag (" + cartCount + ")"} onClose={() => setCartOpen(false)}>
      {cartProducts.length ? <>
        <div className="cart-items">{cartProducts.map(({ product, quantity }) => <div className="cart-item" key={product.variantId}>
          <div className="cart-image"><Image src={product.image} alt={product.imageAlt} fill sizes="88px" /></div>
          <div className="cart-item-info"><h3>{product.name}</h3><p>{formatPrice(product.priceMinor, product.currency)}</p>
            {product.variants.length > 1 && <p>{product.variants.find((variant) => variant.id === product.variantId)?.name}</p>}
            <div className="quantity-control"><button onClick={() => changeQuantity(product.variantId, -1)} aria-label={"Decrease quantity of " + product.name}><Icon name="minus" width="14" height="14" /></button><span aria-label={"Quantity: " + quantity}>{quantity}</span><button disabled={quantity >= product.stock} onClick={() => changeQuantity(product.variantId, 1)} aria-label={"Increase quantity of " + product.name}><Icon name="plus" width="14" height="14" /></button></div>
          </div>
          <button className="icon-button remove-item" onClick={() => setCart((previous) => { const next = { ...previous }; delete next[product.variantId]; return next; })} aria-label={"Remove " + product.name + " from bag"}><Icon name="close" width="16" height="16" /></button>
        </div>)}</div>
        {subtotals.map((subtotal) => <div className="cart-subtotal" key={subtotal.currency}><span>Subtotal{subtotals.length > 1 ? " (" + subtotal.currency + ")" : ""}</span><strong>{formatPrice(subtotal.minor, subtotal.currency)}</strong></div>)}
        <p className="cart-disclaimer">This is a demo bag. Checkout, payment, and shipping are not available. Stock is a browsing snapshot and is not reserved. Your bag resets when you refresh.</p>
        <button className="button button-dark w-full" disabled>Checkout unavailable in demo</button><button className="continue-link" onClick={() => setCartOpen(false)}>Continue exploring</button>
      </> : <div className="empty-state"><Icon name="bag" width="36" height="36" /><h3>Good things are waiting.</h3><p>Your bag is empty. Find a little something for your everyday.</p><button className="button button-dark" onClick={() => { setCartOpen(false); document.getElementById("featured")?.scrollIntoView({ behavior: "smooth" }); }}>Discover the collection <Icon name="arrow" /></button></div>}
    </Modal>}
  </>;
}
