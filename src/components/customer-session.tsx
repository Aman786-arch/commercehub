"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { authDestination, registrationConfirmation, type AuthCompletion, type CustomerSession } from "@/lib/auth/navigation";

type State = { session: CustomerSession; checkedPath: string | null };
const protectedPath = (path: string) => ["/account", "/verify-email", "/checkout", "/orders", "/admin"].includes(path) || path.startsWith("/orders/") || path.startsWith("/admin/");
type Value = State & { complete: (kind: AuthCompletion) => Promise<void>; notice: string; dismissed: string | null; dismiss: (id: string) => void };
const Context = createContext<Value | null>(null);
export function CustomerSessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<State>({ session: null, checkedPath: null });
  const [notice, setNotice] = useState("");
  const [dismissed, dismiss] = useState<string | null>(null);
  const sequence = useRef(0);
  const navigating = useRef<string | null>(null);
  const updates = useRef<BroadcastChannel | null>(null);
  const refreshSession = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const response = await fetch("/api/auth/get-session", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) return; // An outage must not silently sign the customer out.
      const session: CustomerSession = await response.json();
      if (request === sequence.current) {
        setState({ session, checkedPath: pathname });
        if (!session && !navigating.current && protectedPath(pathname)) {
          navigating.current = "/login";
          router.replace("/login"); router.refresh();
        }
      }
    } catch { /* Keep the last known state; server authorization remains authoritative. */ }
  }, [pathname, router]);
  useEffect(() => {
    if (navigating.current === pathname) navigating.current = null;
    const timer = setTimeout(() => { void refreshSession(); }, 0);
    const revalidate = () => {
      // Hide private client snapshots while a shared browser's current cookie
      // is checked. Keep the last user in memory; this never revokes a session.
      setState(previous => ({ ...previous, checkedPath: null }));
      void refreshSession();
      if (protectedPath(pathname)) router.refresh();
    };
    window.addEventListener("focus", revalidate);
    window.addEventListener("pageshow", revalidate);
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("commercehub-auth-changes");
    updates.current = channel;
    if (channel) channel.onmessage = event => { if (event.data === "changed") revalidate(); };
    const invalidate = () => { ++sequence.current; };
    const closeUpdates = () => { updates.current = null; channel?.close(); };
    return () => { clearTimeout(timer); invalidate(); closeUpdates(); window.removeEventListener("focus", revalidate); window.removeEventListener("pageshow", revalidate); };
  }, [pathname, refreshSession, router]);
  useEffect(() => {
    if (!state.session) return;
    const timer = setTimeout(() => {
      setState({ session: null, checkedPath: null });
      void refreshSession();
      router.refresh();
    }, Math.max(0, Math.min(Date.parse(state.session.expiresAt) - Date.now(), 2_147_483_647)));
    return () => clearTimeout(timer);
  }, [state.session, refreshSession, router]);
  const complete = useCallback(async (kind: AuthCompletion) => {
    if (navigating.current) return;
    const destination = authDestination(kind);
    navigating.current = destination; // Set before the async read so the auth-page guard cannot navigate twice.
    if (kind !== "register") {
      updates.current?.postMessage("changed"); // No identity, session IDs or tokens.
      setState(previous => ({ ...previous, checkedPath: null }));
    }
    if (kind === "register") setNotice(registrationConfirmation);
    else setNotice("");
    if (kind === "logout") { ++sequence.current; setState({ session: null, checkedPath: null }); dismiss(null); }
    else await refreshSession();
    router.replace(destination);
    router.refresh();
  }, [refreshSession, router]);
  return <Context.Provider value={{ ...state, complete, notice, dismissed, dismiss }}>{children}</Context.Provider>;
}
export function useCustomerSession() {
  const value = useContext(Context);
  if (!value) throw new Error("CustomerSessionProvider is required.");
  return value;
}
