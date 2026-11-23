"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { filterProducts, formatPrice, selectVariant, stockMessage } from "@/lib/catalog";
import { DEMO_CHECKOUT_URL } from "@/lib/demo-link";
import type { CatalogDTO, CategoryFilter, ProductDTO as Product } from "@/types/catalog";
import { Header } from "./header";
import { Hero } from "./hero";
import { Icon, type IconName } from "./icon";
import { ProductCard } from "./product-card";
import { Footer } from "./footer";
import { Modal } from "./modal";
import { useBrowsingSession } from "./browsing-session";
import { VerificationNotice } from "./verification-notice";
import type { CustomerSession } from "@/lib/auth/navigation";
import { useCart } from "./cart-provider";
import { CartContents } from "./cart-contents";

const benefits: { icon: IconName; title: string; text: string }[] = [
  { icon: "leaf", title: "Thoughtfully selected", text: "Good design, in every detail" },
  { icon: "bag", title: "Something for every day", text: "Your world, all in one place" },
  { icon: "heart", title: "Find your favorites", text: "Keep a little inspiration close" },
  { icon: "shield", title: "Explore with confidence", text: "A transparent demo experience" },
];

const information: Record<string, string> = {
  "Shipping & returns": "This is an illustrative storefront. Checkout can save pending order records, but payments, shipping and returns are not connected. Delivery estimates and return policies must be finalized before launch.",
  "Frequently asked questions": "You can browse, search, save favorites, and use the bag. Guest bags are saved on this browser; signed-in bags are saved to your account across visits and devices. Availability and prices are checked again on the server. Purchases are not available.",
  "Contact CommerceHub": "CommerceHub is currently a demo. Customer support and contact forms are not connected yet. Customer accounts and checkout collect the information needed to prepare your account and pending orders.",
  Privacy: "Accounts store your name, normalized email, password hash and sessions securely on the server. Saved addresses and pending orders store contact and shipping details plus immutable order item snapshots. Account bags store variant IDs and quantities on the server; guest bags store only variant IDs, quantities and transfer metadata in this browser. Checkout contact/address details are not saved in browser storage. Search and favorites stay in memory. Payment information is not collected. No tracking integrations have been added.",
  Terms: "CommerceHub offers customer accounts, email verification, and an illustrative storefront. Product details, prices, and photography are for demonstration. Purchases, payments, and shipping commitments are not available. Password recovery is planned for a later phase.",
};

export function Storefront({ catalog, initialSession = null }: { catalog: CatalogDTO; initialSession?: CustomerSession }) {
  const { categories, products } = catalog;
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [sort, setSort] = useState("featured");
  const { saved, setSaved } = useBrowsingSession();
  const { cart, mutate, refresh: refreshCart, ready: cartReady } = useCart();
  const [savedOnly, setSavedOnly] = useState(false);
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
  async function addToCart(product: Product) {
    if (!cartReady) { notify("Your bag is loading. Please try again in a moment."); return; }
    const success = await mutate({ type: "add", variantId: product.variantId, quantity: 1 });
    notify(success ? product.name + " is in your bag." : "We couldn't update your bag. Open it for details and retry.");
  }
  function toggleSave(product: Product) {
    setSaved((previous) => previous.includes(product.id) ? previous.filter((id) => id !== product.id) : [...previous, product.id]);
    notify(saved.includes(product.id) ? `${product.name} removed from favorites.` : `${product.name} saved to favorites.`);
  }
  function selectCategory(next: CategoryFilter) { setCategory(next); setSavedOnly(false); }
  function resetFilters() { setCategory("all"); setQuery(""); setSavedOnly(false); setSort("featured"); }

  const search = query.trim().toLowerCase();
  const filtered = filterProducts(catalog, { query, category, savedOnly, saved, sort });
  const cartCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  const currencies = [...new Set(products.map((product) => product.currency))].sort();
  const catalogMessage = catalog.status === "loading"
    ? { title: "Good things are on their way.", text: "Loading the collection..." }
    : catalog.status === "unavailable"
      ? { title: "Our collection is temporarily unavailable.", text: "We couldn't load the collection. Please try again shortly." }
      : catalog.status === "empty"
        ? { title: "Something good is taking shape.", text: "There are no published products to explore just yet. Please check back soon." }
        : null;

  return <>
    <Header initialSession={initialSession} categories={categories} query={query} onSearch={setQuery} onCategory={selectCategory} cartCount={cartCount} onCart={() => { void refreshCart(); setCartOpen(true); }} onNewEdit={() => { resetFilters(); setSort("newest"); }} onSaved={() => { setSavedOnly(true); setCategory("all"); setQuery(""); document.getElementById("featured")?.scrollIntoView({ behavior: "smooth" }); }} />
    <VerificationNotice initialSession={initialSession} />
    <main id="main">
      <Hero />
      <div className="container benefits">{benefits.map((benefit) => <div className="benefit" key={benefit.title}><Icon name={benefit.icon} /><div><h2>{benefit.title}</h2><p>{benefit.text}</p></div></div>)}</div>
      {categories.length > 0 && <section className="container section category-section" id="categories" aria-labelledby="category-title">
        <div className="section-heading"><div><p className="eyebrow">THE WORLDS OF COMMERCEHUB</p><h2 id="category-title">Considered for the way you live.</h2></div><a className="text-link" href="#featured" onClick={resetFilters}>Explore every world <Icon name="arrow" /></a></div>
        <div className="category-grid">{categories.map((item, index) => <a key={item.id} className="category-card" href="#featured" onClick={() => { selectCategory(item.id); setQuery(""); }}><div className="category-image"><Image src={item.image} alt={item.alt} fill sizes="(max-width: 700px) 46vw, 24vw" /><span className="category-number">0{index + 1}</span></div><div className="category-copy"><div><h3>{item.name}</h3><p>{item.description}</p></div><span className="category-arrow"><Icon name="arrow" /></span></div></a>)}</div>
      </section>}
      <section className="featured-section section" id="featured" aria-labelledby="featured-title"><div className="container">
        <div className="section-heading"><div><p className="eyebrow">THE CONSIDERED COLLECTION</p><h2 id="featured-title">{savedOnly ? "Your personal edit." : "Objects of distinction."}</h2></div><p className="section-description">Beautiful in form. Thoughtful in purpose.</p></div>
        <div className="product-toolbar"><div className="filter-tabs" role="group" aria-label="Filter products by category"><button aria-pressed={category === "all" && !savedOnly} onClick={() => { setCategory("all"); setSavedOnly(false); }}>All finds</button>{categories.map((item) => <button key={item.id} aria-pressed={category === item.id && !savedOnly} onClick={() => selectCategory(item.id)}>{item.name}</button>)}<button aria-pressed={savedOnly} onClick={() => setSavedOnly(!savedOnly)}><Icon name="heart" /> Saved{saved.length > 0 ? ` (${saved.length})` : ""}</button></div><div className="sort-control"><label htmlFor="product-sort">Sort by:</label><select id="product-sort" value={sort} onChange={(event) => setSort(event.target.value)}><option value="featured">Featured</option><option value="newest">New arrivals</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option></select></div></div>
        <p className="result-count" role="status">{filtered.length} considered {filtered.length === 1 ? "find" : "finds"}{query.trim() && <> for “{query.trim()}”</>}{(search || savedOnly || category !== "all") && <button onClick={resetFilters}>Clear filters</button>}</p>
        {filtered.length ? <div className="product-grid">{filtered.map((product) => <ProductCard key={product.id} product={product} saved={saved.includes(product.id)} canAdd={cartReady} onSave={() => toggleSave(product)} onAdd={() => addToCart(product)} onView={() => setSelected(product)} />)}</div> : <div className="empty-state" role={catalog.status === "unavailable" ? "alert" : "status"}><Icon name={savedOnly ? "heart" : "search"} width="32" height="32" /><h3>{catalogMessage?.title ?? (savedOnly ? "Keep your favorites close." : "A fresh start?")}</h3><p>{catalogMessage?.text ?? (savedOnly ? "Tap the heart on any product to save it here." : "No finds match these filters. Try another search or explore the full collection.")}</p>{catalog.status === "ready" && <button className="button button-dark" onClick={resetFilters}>Explore all finds <Icon name="arrow" /></button>}{catalog.status === "unavailable" && <button className="button button-dark" onClick={() => window.location.reload()}>Try again <Icon name="return" /></button>}</div>}
        <p className="catalog-note">An illustrative INR collection. Purchases and fulfillment are unavailable.</p>
      </div></section>
      <section className="container editorial" id="our-edit" aria-labelledby="edit-title"><div className="editorial-image"><Image src="/images/hero.jpg" alt="Sunlit interior with warm timber, natural textures and thoughtfully arranged furniture" fill sizes="(max-width: 700px) 100vw, 52vw" /><span className="editorial-image-note">THE BEAUTY OF A WELL-CONSIDERED SPACE</span></div><div className="editorial-story"><p className="eyebrow">THE COMMERCEHUB POINT OF VIEW</p><h2 id="edit-title">A little less.<br />A little <em>better.</em></h2><div className="editorial-copy"><p>Not more things. More meaning in the things you choose. We find beauty in the balance of a shape, the warmth of a texture, the small details that make a space your own.</p><a className="text-link" href="#featured" onClick={resetFilters}>Find your everyday extraordinary <Icon name="arrow" /></a></div><span className="editorial-signature">Considered, always.</span></div></section>
    </main>
    <Footer onInfo={setInfo} currencies={currencies} />
    <div role="status" aria-live="polite" aria-atomic="true" className={`toast ${announcement ? "toast-visible" : ""}`}>{announcement && <><Icon name="check" /><span>{announcement}</span></>}</div>
    {info && <Modal title={info} onClose={() => setInfo(null)}><div className="info-content"><span className="demo-label">COMMERCEHUB DEMO</span><p>{information[info]}</p><button className="button button-dark" onClick={() => setInfo(null)}>Keep exploring <Icon name="arrow" /></button></div></Modal>}
    {selected && <Modal title="A closer look" wide onClose={() => setSelected(null)}>
      <div className="product-detail">
        <div><div className="detail-image"><Image src={selected.image} alt={selected.imageAlt} fill sizes="(max-width: 700px) 85vw, 350px" /></div>
          {selected.images.length > 1 && <div className="detail-thumbnails">{selected.images.map((image) => <button key={image.id} onClick={() => setSelected({ ...selected, image: image.url, imageAlt: image.altText })} aria-label={image.altText} aria-pressed={selected.image === image.url}><Image src={image.url} alt="" width={56} height={56} /></button>)}</div>}
        </div>
        <div className="detail-copy">
          <p className="eyebrow">{selected.brand}</p><h3>{selected.name}</h3>
          <p className="detail-price">{formatPrice(selected.priceMinor, selected.currency)} {selected.originalPriceMinor !== null && selected.originalPriceMinor > selected.priceMinor && <del>{formatPrice(selected.originalPriceMinor, selected.currency)}</del>}</p>
          <p>{selected.description}</p>
          {selected.variants.length > 1 && <label className="variant-control">Option<select value={selected.variantId} onChange={(event) => setSelected(selectVariant(selected, event.target.value))}>{selected.variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.name} — {formatPrice(variant.priceMinor, variant.currency)}{(variant.inventoryStatus ?? (variant.stock ? "in-stock" : "out-of-stock")) === "out-of-stock" ? " (out of stock)" : ""}</option>)}</select></label>}
          <p className="detail-note">{selected.currency} pricing · {stockMessage(selected)}</p>
          <p className="detail-note"><a href={DEMO_CHECKOUT_URL}>Try the separate INR Test Mode checkout</a>. Production products and bags are not transferred.</p>
          <button className="button button-dark" disabled={selected.purchaseDisabled || !cartReady || selected.stock === 0} onClick={() => { addToCart(selected); setSelected(null); }}>{selected.purchaseDisabled ? "Purchases disabled" : selected.stock > 0 ? "Add to bag" : "Out of stock"} <Icon name="plus" /></button>
          <button className="text-link" onClick={() => toggleSave(selected)}><Icon name="heart" />{saved.includes(selected.id) ? "Remove from favorites" : "Save for inspiration"}</button>
        </div>
      </div>
    </Modal>}
    {cartOpen && <Modal title={"Your bag (" + cartCount + ")"} onClose={() => setCartOpen(false)}>
      <CartContents onContinue={() => setCartOpen(false)} />
    </Modal>}
  </>;
}
