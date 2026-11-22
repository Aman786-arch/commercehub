"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { CartAction, CartDTO, CartResult } from "@/types/cart";
import { useCustomerSession } from "./customer-session";
import { confirmGuestMerge, editGuest, GUEST_CART_KEY, readGuest, writeGuest } from "@/lib/cart/guest";
import { parseCartAction } from "@/lib/cart/policy";
import { usePathname } from "next/navigation";

const empty: CartDTO = { items: [], totals: [] };
type Value = { cart: CartDTO; busy: boolean; ready: boolean; error: string; notice: string; signedIn: boolean; refresh: () => Promise<void>; mutate: (action: Exclude<CartAction, { type: "merge" }>) => Promise<boolean> };
const Context = createContext<Value | null>(null);
async function guestLock<T>(work: () => Promise<T>) {
  if (!navigator.locks) throw new Error("Your browser needs an update before it can save or transfer this bag securely.");
  return navigator.locks.request("commercehub-guest-cart", work);
}
export function CartProvider({ children }: { children: ReactNode }) {
  const { session, checkedPath } = useCustomerSession();
  const pathname = usePathname();
  const sessionId = session?.sessionId;
  const scope = checkedPath === null ? "loading" : session ? `${session.user.id}:${session.sessionId}` : "guest";
  const [snapshot, setSnapshot] = useState<{ scope: string; cart: CartDTO; error: string; notice: string; ready: boolean }>({ scope: "loading", cart: empty, error: "", notice: "", ready: false });
  const [working, setWorking] = useState(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const sequence = useRef(0);
  const lastPath = useRef(pathname);
  const request = useCallback(async (path: string, action?: unknown): Promise<CartResult> => {
    const response = await fetch(path, { method: action ? "POST" : "GET", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", ...(sessionId ? { "X-Cart-Session": sessionId } : {}) }, ...(action ? { body: JSON.stringify(action) } : {}) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Unable to update your bag.");
    return result;
  }, [sessionId]);
  const schedule = useCallback((operation: () => Promise<boolean>) => {
    const generation = sequence.current;
    const next = queue.current.catch(() => {}).then(() => generation === sequence.current ? operation() : false);
    queue.current = next;
    return next;
  }, []);
  const load = useCallback(async (action?: Exclude<CartAction, { type: "merge" }>): Promise<boolean> => {
    if (scope === "loading") return false;
    const generation = sequence.current;
    setWorking(true);
    try {
      let result: CartResult;
      if (scope === "guest") {
        result = await guestLock(async () => {
          const batch = readGuest(localStorage, () => crypto.randomUUID());
          const proposed = action ? editGuest(batch, parseCartAction(action) as typeof action) : batch;
          const response = proposed.items.length ? await request("/api/cart/preview", { items: proposed.items }) : { cart: empty };
          let adjusted = false;
          if (action) {
            if (action.type !== "remove") {
              const item = response.cart.items.find(item => item.variantId === action.variantId);
              if (!item?.stock) throw new Error("This item is currently unavailable or out of stock.");
            }
            // Use the current server stock ceiling, never a client-supplied price.
            proposed.items = proposed.items.map(item => {
              const stock = response.cart.items.find(line => line.variantId === item.variantId)?.stock;
              const quantity = stock ? Math.min(item.quantity, stock) : item.quantity;
              adjusted ||= quantity !== item.quantity;
              return { ...item, quantity };
            });
            writeGuest(localStorage, proposed);
            for (const line of response.cart.items) {
              const quantity = proposed.items.find(item => item.variantId === line.variantId)?.quantity;
              if (quantity) { line.quantity = quantity; if (line.status === "reduced-stock") line.status = "available"; }
            }
          }
          return { ...response, ...(batch.pending ? { notice: "A guest bag transfer is awaiting confirmation. Sign in to retry it; your items are kept safely." } : adjusted ? { notice: "Quantity adjusted to current availability." } : {}) };
        });
      } else {
        const ownCart = () => action ? request("/api/cart", action) : request("/api/cart");
        let guestItemsPresent = false;
        try { guestItemsPresent = readGuest(localStorage, () => crypto.randomUUID()).items.length > 0; } catch { /* Saved account carts do not require browser storage. */ }
        result = !guestItemsPresent ? await ownCart() : await guestLock(async () => {
          const batch = readGuest(localStorage, () => crypto.randomUUID());
          let merged: CartResult | undefined;
          if (batch.items.length) {
            // Freeze before sending. A lost response must not turn a previously
            // committed snapshot into an editable, replayable second transfer.
            writeGuest(localStorage, { ...batch, pending: true });
            merged = await request("/api/cart", { type: "merge", mergeId: batch.id, items: batch.items });
            if (!merged.guestConsumed) throw new Error("Your guest bag transfer could not be confirmed. Please retry.");
            confirmGuestMerge(localStorage, batch.id);
          }
          if (action) { const updated = await request("/api/cart", action); return { ...updated, notice: [merged?.notice, updated.notice].filter(Boolean).join(" ") }; }
          return merged ?? request("/api/cart");
        });
      }
      if (sequence.current === generation) setSnapshot({ scope, cart: result.cart, error: "", notice: result.notice ?? "", ready: true });
      return true;
    } catch (error) {
      if (sequence.current === generation) setSnapshot(previous => ({ scope, cart: previous.scope === scope ? previous.cart : empty, notice: "", ready: true, error: error instanceof DOMException ? "Your browser couldn't save your bag. Enable site storage and retry." : error instanceof Error ? error.message : "Your bag is temporarily unavailable." }));
      return false;
    } finally { if (sequence.current === generation) setWorking(false); }
  }, [scope, request]);
  const refresh = useCallback(async () => { await schedule(() => load()); }, [schedule, load]);
  useEffect(() => {
    ++sequence.current;
    const timer = setTimeout(() => { void refresh(); }, 0);
    const revalidate = () => { void refresh(); };
    const storage = (event: StorageEvent) => { if (event.key === GUEST_CART_KEY) void refresh(); };
    window.addEventListener("focus", revalidate); window.addEventListener("pageshow", revalidate); window.addEventListener("storage", storage);
    const invalidate = () => { ++sequence.current; };
    return () => { invalidate(); clearTimeout(timer); window.removeEventListener("focus", revalidate); window.removeEventListener("pageshow", revalidate); window.removeEventListener("storage", storage); };
  }, [refresh]);
  useEffect(() => {
    // A route change refreshes data without cancelling valid queued writes for
    // the same session. Only an ownership/session boundary invalidates them.
    if (lastPath.current !== pathname) { lastPath.current = pathname; void refresh(); }
  }, [pathname, refresh]);
  const current = snapshot.scope === scope ? snapshot : { cart: empty, error: "", notice: "", ready: false };
  return <Context.Provider value={{ ...current, busy: working || !current.ready, signedIn: !!session, refresh, mutate: action => schedule(() => load(action)) }}>{children}</Context.Provider>;
}
export function useCart() {
  const context = useContext(Context); if (!context) throw new Error("CartProvider is required."); return context;
}
