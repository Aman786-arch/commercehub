"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useCustomerSession } from "./customer-session";
import { useCart } from "./cart-provider";
import { isUuid } from "@/lib/cart/policy";
import type { CheckoutData } from "@/types/order";
import { CheckoutFields } from "./checkout-fields";
import { OrderSummary } from "./order-summary";

export function CheckoutForm() {
  const { session, checkedPath } = useCustomerSession(); const { ready, busy: cartBusy, error: cartError } = useCart(); const router = useRouter();
  const [data, setData] = useState<CheckoutData | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [addressId, setAddressId] = useState(""); const [uncertain, setUncertain] = useState(false); const [existing, setExisting] = useState("");
  const key = useRef(""); const pending = useRef<Record<string, unknown> | null>(null);
  const active = useRef(true);
  useEffect(() => { active.current = checkedPath !== null; return () => { active.current = false; }; }, [checkedPath, session?.sessionId]);
  const load = useCallback(async () => {
    if (!session) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/checkout", { credentials: "same-origin", cache: "no-store", headers: { "X-Checkout-Session": session.sessionId } });
      const result = await response.json();
      if (!active.current) return;
      if (!response.ok) { setError(result.error ?? "Checkout is unavailable."); return; }
      setData(result); if (!key.current) key.current = crypto.randomUUID();
    } catch { setError("Unable to connect to checkout. Please retry shortly."); }
    finally { setBusy(false); }
  }, [session]);
  useEffect(() => { if (ready && !cartBusy && !cartError && !pending.current) { const timer = setTimeout(() => { void load(); }, 0); return () => clearTimeout(timer); } }, [ready, cartBusy, cartError, load]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!session || !data?.quote || cartError) return;
    const form = new FormData(event.currentTarget);
    if (!pending.current) pending.current = { idempotencyKey: key.current, quoteHash: data.quote.quoteHash, contactEmail: form.get("contactEmail"), contactPhone: form.get("contactPhone"),
      ...(addressId ? { addressId, saveAddress: false } : { shipping: Object.fromEntries(["fullName", "line1", "line2", "city", "region", "postalCode", "country"].map(name => [name, form.get(name)])), saveAddress: form.get("saveAddress") === "on" }) };
    setBusy(true); setError(""); setExisting("");
    try {
      const response = await fetch("/api/checkout", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Checkout-Session": session.sessionId }, body: JSON.stringify(pending.current) });
      const result = await response.json();
      if (!active.current) { setUncertain(true); return; }
      if (!response.ok) {
        setError(result.error ?? "Unable to create a pending order.");
        if (response.status < 500) { pending.current = null; key.current = crypto.randomUUID(); setUncertain(false); }
        else setUncertain(true);
        if (isUuid(result.existingOrderId)) setExisting(result.existingOrderId);
        return;
      }
      if (!isUuid(result.order?.id)) throw new Error("Invalid order confirmation");
      router.replace(`/orders/${result.order.id}`); router.refresh();
    } catch { setUncertain(true); setError("The result could not be confirmed. Retry the same request or check your order history; your bag is unchanged."); }
    finally { setBusy(false); }
  }
  if (cartError) return <div role="alert" className="commerce-panel"><h1>Let’s check your bag first.</h1><p>{cartError}</p><Link href="/cart" className="text-link">Return to your bag and retry</Link></div>;
  if (!data) return <div className="commerce-panel"><p role={error ? "alert" : "status"}>{error || "Preparing checkout..."}</p>{error && <button className="text-link" onClick={() => void load()} disabled={busy}>Retry checkout</button>}</div>;
  if (!data.quote) return <div className="commerce-panel"><h1>A little preparation.</h1><p role="status">{data.issue}</p><Link href="/cart" className="text-link">Update your bag</Link></div>;
  return <><header className="commerce-heading"><p className="eyebrow">ONE STEP CLOSER</p><h1>Make it yours.</h1><p>Create a pending order. No payment will be taken and stock is not reserved.</p></header>
    <div className="checkout-grid"><form className="commerce-panel auth-form" method="post" onSubmit={submit}>
      <CheckoutFields contactEmail={data.contactEmail} addresses={data.addresses} addressId={addressId} onAddressChange={setAddressId} disabled={busy || uncertain || cartBusy} />
      {error && <p role="alert" className="auth-error">{error}</p>}
      {existing && <Link href={`/orders/${existing}`} className="text-link">View your existing pending order</Link>}
      <button className="button button-dark" type="submit" disabled={busy || cartBusy || !!existing}>{busy ? "Please wait..." : uncertain ? "Retry the same request" : "Create pending order"}</button>
      {!uncertain && <button className="text-link" type="button" disabled={busy} onClick={() => void load()}>Refresh totals</button>}
      <Link href="/orders" className="text-link">View order history</Link>
    </form><OrderSummary quote={data.quote} /></div></>;
}
