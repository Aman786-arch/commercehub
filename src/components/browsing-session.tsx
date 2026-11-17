"use client";
import { createContext, useContext, useState, type Dispatch, type SetStateAction, type ReactNode } from "react";
import type { ProductDTO } from "@/types/catalog";

type Bag = Record<string, { product: ProductDTO; quantity: number }>;
type BrowsingState = {
  cart: Bag;
  setCart: Dispatch<SetStateAction<Bag>>;
  saved: string[];
  setSaved: Dispatch<SetStateAction<string[]>>;
};
const BrowsingContext = createContext<BrowsingState | null>(null);

/** Public browsing state only. Never stores identity, tokens or credentials. */
export function BrowsingSession({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<Bag>({});
  const [saved, setSaved] = useState<string[]>([]);
  return <BrowsingContext.Provider value={{ cart, setCart, saved, setSaved }}>{children}</BrowsingContext.Provider>;
}

export function useBrowsingSession() {
  const context = useContext(BrowsingContext);
  if (!context) throw new Error("BrowsingSession provider is required.");
  return context;
}
