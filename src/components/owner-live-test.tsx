"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckoutFields } from "./checkout-fields";
import { RazorpayCheckout } from "./razorpay-checkout";
import { formatPrice } from "@/lib/catalog";
import type { CheckoutQuote, SavedAddress } from "@/types/order";
import type { OwnerTestApproval } from "@/lib/payments/owner-test-policy";
type Readiness = { publicCheckoutEnabled: false; executionEnabled: boolean; permissionsReady: boolean; approval: OwnerTestApproval | null; existingOrder: { id: string; status: string; expiresAt: string } | null; candidates: { name: string; slug: string; variants: { id: string; sku: string; priceMinor: number; currency: string }[] }[] };
type Checkout = { quote: CheckoutQuote; addresses: SavedAddress[]; approvalId: string; contactEmail: string };
async function request<T>(action: string, body?: unknown): Promise<T> {
  const r = await fetch("/api/owner-live-test/" + action, { method: body === undefined ? "GET" : "POST", credentials: "same-origin", cache: "no-store", ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const value = await r.json(); if (!r.ok) throw Error(value.error ?? "Controlled test unavailable."); return value;
}
export function OwnerLiveTest() {
  const [state, setState] = useState<Readiness | null>(null), [checkout, setCheckout] = useState<Checkout | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [order, setOrder] = useState(""), [addressId, setAddressId] = useState("");
  const pending = useRef<unknown>(null);
  const [locked, setLocked] = useState(false);
  useEffect(() => { let active = true; request<Readiness>("readiness").then(s => { if (active) { setState(s); if (s.existingOrder) setOrder(s.existingOrder.id); } }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, []);
  async function review() { setBusy(true); setError(""); try { setCheckout(await request<Checkout>("checkout")); } catch (e) { setError(e instanceof Error ? e.message : "Unable to load approved totals."); } finally { setBusy(false); } }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!checkout || busy) return;
    const form = new FormData(event.currentTarget);
    pending.current ??= { idempotencyKey: checkout.approvalId, quoteHash: checkout.quote.quoteHash, contactEmail: form.get("contactEmail"), contactPhone: form.get("contactPhone"), saveAddress: false, ...(addressId ? { addressId } : { shipping: Object.fromEntries(["fullName", "line1", "line2", "city", "region", "postalCode", "country"].map(k => [k, form.get(k)])) }) };
    setLocked(true);
    setBusy(true); setError(""); try { const result = await request<{ order: { id: string } }>("create", pending.current); setOrder(result.order.id); } catch (e) { setError(e instanceof Error ? e.message : "Check your orders before retrying. Do not create another test."); } finally { setBusy(false); }
  }
  return <section className="commerce-panel"><p className="eyebrow">VERIFIED OWNER ONLY</p><h1>Controlled Live payment test</h1><p>Public checkout remains disabled. Nothing on this page starts a payment automatically.</p>{error && <p role="alert" className="auth-error">{error}</p>}
    {!state && !error && <p role="status">Checking the approved test and permissions…</p>}
    {state && <><p><strong>{state.executionEnabled ? "Approved controlled test available" : "NO-GO — execution is locked"}</strong></p><ul><li>Explicit test approval: {state.approval ? "Configured" : "Not configured"}</li><li>Database write permissions: {state.permissionsReady ? "Ready" : "Separate approval required"}</li><li>Public Live checkout: disabled</li></ul><h2>Current in-stock catalog candidates</h2>{state.candidates.length ? <ul>{state.candidates.flatMap(p => p.variants.map(v => <li key={v.id}>{p.name} · {v.sku} · {formatPrice(v.priceMinor, v.currency)}</li>))}</ul> : <p>No currently approved, published in-stock candidates.</p>}<p>Candidate prices are current catalog data, not permission to charge. Product, shipping and tax treatment require explicit approval.</p>
    {state.executionEnabled && !checkout && !order && <button className="button button-dark" disabled={busy} onClick={() => void review()}>Review the approved test</button>}</>}
    {checkout && !order && <form className="auth-form" onSubmit={create}><h2>Approved total: {formatPrice(checkout.quote.totalMinor, "INR")}</h2><dl className="order-totals"><div><dt>Product × 1</dt><dd>{formatPrice(checkout.quote.subtotalMinor, "INR")}</dd></div><div><dt>Approved shipping</dt><dd>{formatPrice(checkout.quote.shippingMinor, "INR")}</dd></div><div><dt>Additional tax ({state?.approval?.taxPolicy})</dt><dd>{formatPrice(checkout.quote.taxMinor, "INR")}</dd></div></dl><CheckoutFields contactEmail={checkout.contactEmail} addresses={checkout.addresses} addressId={addressId} onAddressChange={setAddressId} disabled={busy || locked} allowSaveAddress={false} /><p>New addresses will not be saved to your account by this controlled test. Only an Indian address is supported.</p><button className="button button-dark" disabled={busy} type="submit">{busy ? "Checking…" : locked ? "Retry the same controlled order" : "Create the single approved pending order"}</button><p>This creates an unpaid order only. The following Pay action charges real money and requires your separate approval.</p></form>}
    {order && <><p>One controlled order is prepared. Do not create another payment after an uncertain result.</p><ControlledPayment order={order} state={state} /></>}
  </section>;
}
function ControlledPayment({ order, state }: { order: string; state: Readiness | null }) {
  const [now] = useState(() => Date.now());
  const previous = state?.existingOrder;
  return <RazorpayCheckout orderId={order} mode="live" controlledOwnerTest recoveryOnly={!state?.executionEnabled || !!previous && (previous.status !== "PENDING_PAYMENT" || Date.parse(previous.expiresAt) <= now)} />;
}
