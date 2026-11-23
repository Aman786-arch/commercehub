"use client";

import { useState } from "react";
import Link from "next/link";
import { DEMO_CHECKOUT_URL } from "@/lib/demo-link";
import type { CategoryDTO, CategoryFilter } from "@/types/catalog";
import { Brand } from "./brand";
import { Icon } from "./icon";
import { useCustomerSession } from "./customer-session";
import type { CustomerSession } from "@/lib/auth/navigation";

interface HeaderProps {
  initialSession?: CustomerSession;
  categories: CategoryDTO[];
  query: string;
  onSearch: (value: string) => void;
  onCategory: (category: CategoryFilter) => void;
  cartCount: number;
  onCart: () => void;
  onSaved: () => void;
  onNewEdit: () => void;
}
export function Header({ categories, query, onSearch, onCategory, cartCount, onCart, onSaved, onNewEdit, initialSession = null }: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { session, checkedPath } = useCustomerSession();
  const current = checkedPath === null ? initialSession : session;
  return <>
    <a href="#main" className="skip-link">Skip to content</a>
    <div className="announcement"><span>A considered collection. An inspired everyday.</span><a href={DEMO_CHECKOUT_URL}>Try demo checkout</a></div>
    <header className="site-header">
      <div className="container header-main">
        <Brand />
        <form className="search-form" role="search" onSubmit={(event) => { event.preventDefault(); document.getElementById("featured")?.scrollIntoView({ behavior: "smooth" }); }}>
          <Icon name="search" /><label className="sr-only" htmlFor="site-search">Search products</label><input id="site-search" type="search" placeholder="Find your next favorite thing…" value={query} onChange={(event) => onSearch(event.target.value)} /><span className="search-hint" aria-hidden="true">Explore</span>
        </form>
        <div className="header-actions">
          <Link href="/account" className="header-action"><Icon name="user" /><span>{current ? "Your account" : "Account"}</span></Link>
          <button onClick={onSaved} className="icon-button saved-header" aria-label="View saved products"><Icon name="heart" /></button>
          <button onClick={onCart} className="header-action" aria-label={`Open shopping bag, ${cartCount} items`}><Icon name="bag" /><span>Bag</span><span className="cart-count">{cartCount}</span></button>
          <button className="icon-button mobile-menu-button" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen} aria-controls="category-navigation" onClick={() => setMenuOpen(!menuOpen)}><Icon name={menuOpen ? "close" : "menu"} /></button>
        </div>
      </div>
      <div className={`nav-wrap ${menuOpen ? "nav-open" : ""}`} id="category-navigation"><nav className="container category-nav" aria-label="Main navigation">
        <a href="#featured" className="all-categories" onClick={() => { onCategory("all"); setMenuOpen(false); }}><Icon name="menu" /> All categories</a>
        {categories.map((category) => <a key={category.id} href="#featured" onClick={() => { onCategory(category.id); setMenuOpen(false); }}>{category.name}</a>)}
        <a href="#featured" className="nav-new" onClick={() => { onNewEdit(); setMenuOpen(false); }}>The new edit <span className="tiny-dot" /></a><span className="nav-note">Objects for a life well lived.</span>
      </nav></div>
    </header>
  </>;
}
