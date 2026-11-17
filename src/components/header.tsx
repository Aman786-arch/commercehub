"use client";

import { useState } from "react";
import type { CategoryDTO, CategoryFilter } from "@/types/catalog";
import { Brand } from "./brand";
import { Icon } from "./icon";

interface HeaderProps {
  categories: CategoryDTO[];
  query: string;
  onSearch: (value: string) => void;
  onCategory: (category: CategoryFilter) => void;
  cartCount: number;
  onCart: () => void;
  onAccount: () => void;
  onSaved: () => void;
  onNewEdit: () => void;
}
export function Header({ categories, query, onSearch, onCategory, cartCount, onCart, onAccount, onSaved, onNewEdit }: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  return <>
    <a href="#main" className="skip-link">Skip to content</a>
    <div className="announcement"><span>A little inspiration for your everyday.</span><a href="#featured">Discover the collection <span aria-hidden="true">↗</span></a></div>
    <header className="site-header">
      <div className="container header-main">
        <Brand />
        <form className="search-form" role="search" onSubmit={(event) => { event.preventDefault(); document.getElementById("featured")?.scrollIntoView({ behavior: "smooth" }); }}>
          <Icon name="search" /><label className="sr-only" htmlFor="site-search">Search products</label><input id="site-search" type="search" placeholder="Find your next favorite thing…" value={query} onChange={(event) => onSearch(event.target.value)} /><span className="search-hint" aria-hidden="true">Explore</span>
        </form>
        <div className="header-actions">
          <button onClick={onAccount} className="header-action"><Icon name="user" /><span>Account</span></button>
          <button onClick={onSaved} className="icon-button saved-header" aria-label="View saved products"><Icon name="heart" /></button>
          <button onClick={onCart} className="header-action" aria-label={`Open shopping bag, ${cartCount} items`}><Icon name="bag" /><span>Bag</span><span className="cart-count">{cartCount}</span></button>
          <button className="icon-button mobile-menu-button" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen} aria-controls="category-navigation" onClick={() => setMenuOpen(!menuOpen)}><Icon name={menuOpen ? "close" : "menu"} /></button>
        </div>
      </div>
      <div className={`nav-wrap ${menuOpen ? "nav-open" : ""}`} id="category-navigation"><nav className="container category-nav" aria-label="Main navigation">
        <a href="#featured" className="all-categories" onClick={() => { onCategory("all"); setMenuOpen(false); }}><Icon name="menu" /> All categories</a>
        {categories.map((category) => <a key={category.id} href="#featured" onClick={() => { onCategory(category.id); setMenuOpen(false); }}>{category.name}</a>)}
        <a href="#featured" className="nav-new" onClick={() => { onNewEdit(); setMenuOpen(false); }}>The new edit <span className="tiny-dot" /></a><span className="nav-note">Considered finds. Everyday prices.</span>
      </nav></div>
    </header>
  </>;
}
