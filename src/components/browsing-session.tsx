"use client";
import { createContext, useContext, useState, type Dispatch, type SetStateAction, type ReactNode } from "react";
type BrowsingState = {
  saved: string[];
  setSaved: Dispatch<SetStateAction<string[]>>;
};
const BrowsingContext = createContext<BrowsingState | null>(null);

/** Public browsing state only. Never stores identity, tokens or credentials. */
export function BrowsingSession({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<string[]>([]);
  return <BrowsingContext.Provider value={{ saved, setSaved }}>{children}</BrowsingContext.Provider>;
}

export function useBrowsingSession() {
  const context = useContext(BrowsingContext);
  if (!context) throw new Error("BrowsingSession provider is required.");
  return context;
}
