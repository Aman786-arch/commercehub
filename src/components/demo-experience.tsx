"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import Script from "next/script";
import { Brand } from "./brand";
import { DEMO_NOTICE, DEMO_PRODUCTS, type DemoProduct, type DemoSession, type DemoState, type DemoPayment, type CartDTO, type CheckoutQuote, type OrderDTO, type OrderHistory } from "@/lib/demo/contracts";
const money = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(n / 100);
type View = "collection" | "bag" | "history" | "order";
type ProviderCallback = {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
};
export function DemoExperience() {
    const [view, setView] = useState<View>("collection"), [available, setAvailable] = useState(false), [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [session, setSession] = useState<DemoSession | null>(null), [products, setProducts] = useState<DemoProduct[]>([]), [selected, setSelected] = useState<string[]>([]), [cart, setCart] = useState<CartDTO | null>(null), [order, setOrder] = useState<OrderDTO | null>(null), [history, setHistory] = useState<OrderHistory | null>(null), [notice, setNotice] = useState(""), [scriptReady, setScriptReady] = useState(false), [uncertain, setUncertain] = useState(false);
    const current = useRef<DemoSession | null>(null), lock = useRef(false), key = useRef<string | null>(null), generation = useRef(0);
    const api = useCallback(async <T,>(path: string, body?: unknown, method?: string): Promise<T> => {
        const r = await fetch("/api/demo" + path, { method: method ?? (body === undefined ? "GET" : "POST"), credentials: "same-origin", cache: "no-store", headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(current.current ? { "x-demo-csrf": current.current.csrfToken } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        const data = await r.json();
        if (!r.ok)
            throw new Error(data.error ?? "The demo is temporarily unavailable.");
        return data;
    }, []);
    useEffect(() => {
        let active = true;
        const load = async () => {
            const run = ++generation.current;
            try {
                const state = await api<DemoState>("/session");
                if (!active || generation.current !== run)
                    return;
                const changed = state.session?.id !== current.current?.id;
                current.current = state.session;
                setSession(state.session);
                setProducts(state.products);
                setAvailable(true);
                if (changed) {
                    setOrder(null);
                    setHistory(null);
                    setCart(null);
                    setSelected([]);
                    setUncertain(false);
                    key.current = null;
                }
                if (state.session) {
                    const result = await api<{
                        cart: CartDTO;
                    }>("/cart");
                    if (active && generation.current === run) {
                        setCart(result.cart);
                        setSelected(state.products.filter(p => result.cart.items.some(i => i.variantId === p.variantId)).map(p => p.code));
                    }
                }
            }
            catch {
                if (active && generation.current === run) {
                    setAvailable(false);
                    setNotice("You can explore the collection. Interactive checkout will open when the demo service is ready.");
                }
            }
            finally {
                if (active)
                    setLoading(false);
            }
        };
        void load();
        const focus = () => { if (!lock.current)
            void load(); };
        window.addEventListener("focus", focus);
        return () => { active = false; window.removeEventListener("focus", focus); };
    }, [api]);
    async function action(work: () => Promise<void>) { if (lock.current)
        return; lock.current = true; setBusy(true); setNotice(""); try {
        await work();
    }
    catch (e) {
        setNotice(e instanceof Error ? e.message : "Please try again.");
    }
    finally {
        lock.current = false;
        setBusy(false);
    } }
    async function start() { const state = await api<DemoState>("/session", {}); if (!state.session)
        throw new Error("Unable to start demo session."); current.current = state.session; setSession(state.session); setProducts(state.products); return state; }
    function select(code: string) {
        void action(async () => {
            if (!available) {
                setSelected(prev => prev.includes(code) ? prev.filter(c => c !== code) : [...prev, code]);
                setNotice("Preview bag updated. Test checkout is being prepared.");
                return;
            }
            const state = current.current ? { session: current.current, products } : await start();
            const product = state.products.find(p => p.code === code);
            if (!product)
                throw new Error("This demo object is unavailable.");
            const remove = selected.includes(code), result = await api<{
                cart: CartDTO;
            }>("/cart", { type: remove ? "remove" : "set", variantId: product.variantId, ...(remove ? {} : { quantity: 1 }) });
            setCart(result.cart);
            setSelected(state.products.filter(p => result.cart.items.some(i => i.variantId === p.variantId)).map(p => p.code));
            key.current = null;
            setNotice(remove ? "Removed from your demo bag." : "Added to your private demo bag.");
        });
    }
    async function refreshOrder(id: string) { const result = await api<{
        order: OrderDTO;
    }>("/orders/" + id); setOrder(result.order); setView("order"); if (result.order.status === "PAID")
        setUncertain(false); return result.order; }
    async function showHistory() { const data = await api<OrderHistory>("/orders"); setHistory(data); setView("history"); setUncertain(false); }
    function checkout() {
        void action(async () => {
            if (!current.current || !available)
                return;
            if (order?.status === "PENDING_PAYMENT") {
                setView("order");
                return;
            }
            const data = await api<{
                quote: CheckoutQuote | null;
                issue?: string;
            }>("/checkout");
            if (!data.quote)
                throw new Error(data.issue ?? "Review your bag before checkout.");
            key.current ??= crypto.randomUUID();
            try {
                const result = await api<{
                    order: OrderDTO;
                }>("/checkout", { idempotencyKey: key.current, quoteHash: data.quote.quoteHash });
                setOrder(result.order);
                setView("order");
                setUncertain(false);
            }
            catch (e) {
                setUncertain(true);
                throw e;
            }
        });
    }
    function pay() {
        void action(async () => {
            if (!order || !current.current || !window.Razorpay || !scriptReady)
                return;
            if (Date.parse(order.expiresAt) <= Date.now())
                throw new Error("This order has expired. Check recovery before cancelling it.");
            const startedSession = current.current.id, payingOrder = order;
            const data = await api<DemoPayment>("/payments/initiate", { orderId: order.id });
            if (data.status !== "READY") {
                setUncertain(true);
                throw new Error("Payment is being reconciled. Check this order; do not pay again.");
            }
            if (!data.keyId.startsWith("rzp_test_") || data.currency !== "INR" || data.amountMinor !== order.totalMinor)
                throw new Error("Checkout configuration could not be verified.");
            setUncertain(true);
            setNotice("Complete Razorpay Test Checkout. Use a supported test card or mock Netbanking; no real banking details are needed.");
            await new Promise<void>(resolve => {
                const provider = new window.Razorpay!({ key: data.keyId, order_id: data.gatewayOrderId, amount: data.amountMinor, currency: "INR", name: "CommerceHub Demo", description: DEMO_NOTICE, theme: { color: "#4a5141" }, retry: { enabled: false },
                    handler: async (p: ProviderCallback) => {
                        try {
                            if (current.current?.id !== startedSession || p.razorpay_order_id !== data.gatewayOrderId)
                                throw new Error("Demo session changed. Open your order history.");
                            setBusy(true);
                            await api("/payments/verify", { commerceOrderId: payingOrder.id, gatewayPaymentId: p.razorpay_payment_id, signature: p.razorpay_signature });
                            const confirmed = await refreshOrder(payingOrder.id);
                            setNotice(confirmed.status === "PAID" ? "Your demo purchase is confirmed. No real money was charged." : "Your payment needs reconciliation. Check this order before paying again.");
                        }
                        catch {
                            setNotice("Payment confirmation is pending. Check payment status below before retrying.");
                        }
                        finally {
                            lock.current = false;
                            setBusy(false);
                            resolve();
                        }
                    }, modal: { ondismiss: () => { lock.current = false; setBusy(false); setNotice("Checkout closed. Check payment status before trying again."); resolve(); } } });
                provider.on("payment.failed", () => { setNotice("Test payment was not completed. Check payment status before retrying."); lock.current = false; setBusy(false); resolve(); });
                provider.open();
            });
        });
    }
    function recover() { void action(async () => { if (!order)
        return; try {
        const result = await api<{
            status: string;
            retryAllowed?: boolean;
        }>("/payments/recover", { orderId: order.id });
        if (result.retryAllowed)
            setUncertain(false);
    }
    finally {
        await refreshOrder(order.id);
    } setNotice("Order checked against Razorpay. Only a captured test payment confirms a purchase."); }); }
    const displayProducts = products.length ? products : DEMO_PRODUCTS.map(p => ({ ...p, variantId: "", stock: 3 }));
    const bag = displayProducts.filter(p => selected.includes(p.code)), total = cart ? cart.totals.find(t => t.currency === "INR")?.minor ?? 0 : bag.reduce((n, p) => n + p.priceMinor, 0);
    return <div className="demo-experience">
    {available && session && <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" onReady={() => setScriptReady(true)} onError={() => setNotice("Test Checkout could not load. Your order is saved; try again later.")}/>}
    <div className="demo-banner">{DEMO_NOTICE}</div>
    <header className="demo-header container"><Brand /><nav aria-label="Demo navigation"><button aria-current={view === "collection" ? "page" : undefined} onClick={() => setView("collection")}>The collection</button><button aria-current={view === "bag" ? "page" : undefined} onClick={() => setView("bag")}>Demo bag <span>{selected.length}</span></button><button disabled={!session || busy} aria-current={view === "history" ? "page" : undefined} onClick={() => void action(showHistory)}>Your demo orders</button></nav><Link href="/">Back to storefront</Link></header>
    <main id="demo-main" className="container demo-main">
      <div className="demo-context"><span>COMMERCEHUB / THE CHECKOUT ATELIER</span><span>{loading ? "Preparing your visit" : available ? "Razorpay Test Mode" : "Collection preview"}</span></div>
      <div className="demo-status" role="status" aria-live="polite">{notice || "A private collection. A complete purchase journey. No real money or deliveries."}</div>
      {view === "collection" && <>
        <section className="demo-hero"><div><p className="demo-kicker">A LITTLE EXPLORATION, BEAUTIFULLY DONE</p><h1>A considered edit.<br /><em>A checkout to try.</em></h1><p>Choose something lovely. Make it yours for a moment.<br />Experience the journey from first find to final confirmation.</p><a href="#demo-collection" className="demo-button">Explore the demo collection</a><div className="demo-hero-note"><span>No account to create</span><span>No real money charged</span><span>No delivery expected</span></div></div><div className="demo-hero-image"><Image src="/images/lamp.jpg" alt="A sculptural lamp from the demo collection" fill sizes="(max-width: 760px) 100vw, 48vw" priority/><span>THE EVENING LIGHT<small>A synthetic collection, thoughtfully presented.</small></span></div></section>
        <section id="demo-collection" className="demo-collection"><div className="demo-section-heading"><div><p className="demo-kicker">THREE OBJECTS. ONE COMPLETE EXPERIENCE.</p><h2>The demonstration edit</h2></div><p>Test prices in INR. A private bag, just for you.</p></div><div className="demo-product-grid">{displayProducts.map(p => <article key={p.code}><div className="demo-product-image"><Image src={p.image} alt={p.name} fill sizes="(max-width: 600px) 100vw, 30vw"/><span>DEMO EDITION</span></div><div className="demo-product-title"><h3>{p.name}</h3><span>{money(p.priceMinor)}</span></div><p>{p.detail}</p><button disabled={busy || loading || (!selected.includes(p.code) && p.stock < 1)} onClick={() => select(p.code)} className={selected.includes(p.code) ? "demo-button demo-button-outline" : "demo-button"}>{selected.includes(p.code) ? "Remove from demo bag" : p.stock < 1 ? "Demo stock used" : "Add to demo bag"}</button></article>)}</div></section>
        <section className="demo-how"><h2>From discovery to done.</h2><div><h3>Curate your bag</h3><p>Pick from our synthetic collection. Your demo session stays separate from the storefront.</p></div><div><h3>Try Test Checkout</h3><p>Use a Razorpay test card or choose Netbanking and Success on the mock bank page.</p></div><div><h3>See it confirmed</h3><p>We confirm your order only after the server verifies the captured test payment.</p></div></section>
      </>}
      {view === "bag" && <section className="demo-workspace"><div><p className="demo-kicker">YOUR PRIVATE EDIT</p><h1>The demo bag.</h1>{!bag.length ? <p>Your next find is waiting in the collection.</p> : bag.map(p => <article className="demo-bag-item" key={p.code}><Image src={p.image} alt={p.name} width={100} height={110}/><div><h2>{p.name}</h2><p>Demo edition · Quantity 1</p><button disabled={busy} onClick={() => select(p.code)}>Remove</button></div><span>{money(p.priceMinor)}</span></article>)}<button className="demo-text-button" onClick={() => setView("collection")}>Continue exploring</button></div><aside className="demo-summary"><p className="demo-kicker">THE DETAILS</p><h2>A little order,<br /><em>without the commitment.</em></h2><dl><div><dt>Demo subtotal</dt><dd>{money(total)}</dd></div><div><dt>Synthetic shipping</dt><dd>Complimentary</dd></div><div><dt>Test total</dt><dd>{money(total)}</dd></div></dl><p className="demo-payment-notice">{DEMO_NOTICE}</p><button className="demo-button" disabled={!bag.length || busy || !available || uncertain} onClick={checkout}>{busy ? "Preparing…" : available ? "Review demo order" : "Test checkout being prepared"}</button>{uncertain && <button className="demo-text-button" onClick={() => void action(showHistory)}>Check existing orders before retrying</button>}<p>A synthetic delivery address is provided. Please do not enter personal or real banking details.</p></aside></section>}
      {view === "order" && order && <section className="demo-workspace"><div><p className="demo-kicker">{order.status === "PAID" ? "THANK YOU FOR EXPLORING" : "YOUR DEMO ORDER"}</p><h1>{order.status === "PAID" ? "A lovely little\nfinish." : order.status === "CANCELLED" ? "Order cancelled." : "One more moment."}</h1><p>{order.status === "PAID" ? "Your test purchase is confirmed. This is a demonstration receipt; no goods will be shipped." : "Your order is saved. A payment animation alone does not confirm your purchase."}</p><div className="demo-receipt"><span className="demo-order-status">{order.status === "PAID" ? "Demo purchase confirmed" : order.status === "CANCELLED" ? "Cancelled" : "Awaiting captured test payment"}</span><p>Reference {order.id.slice(0, 8).toUpperCase()}</p>{order.items.map(i => <div key={i.variantId}><span>{i.productName} · {i.quantity}</span><strong>{money(i.lineTotalMinor)}</strong></div>)}<div><span>Test total</span><strong>{money(order.totalMinor)}</strong></div></div><button className="demo-text-button" onClick={() => void action(showHistory)} disabled={busy}>View your demo order history</button></div><aside className="demo-summary"><p className="demo-payment-notice">{DEMO_NOTICE}</p>{order.status === "PENDING_PAYMENT" && <><h2>Your final step.</h2><p>Open Razorpay Test Mode. For a simulated payment, select Netbanking, choose a bank, then choose Success on the mock page.</p><button className="demo-button" disabled={busy || !scriptReady || uncertain} onClick={pay}>{busy ? "Checking…" : "Open Test Checkout"}</button><button className="demo-text-button" disabled={busy} onClick={recover}>Check payment status / recover</button>{uncertain && <p>Checkout has been opened. Check payment status before considering another attempt.</p>}<button className="demo-text-button" disabled={busy} onClick={() => void action(async () => { const data = await api<{
        order: OrderDTO;
    }>("/orders/" + order.id, { action: "cancel" }); setOrder(data.order); setUncertain(false); key.current = null; })}>Cancel pending demo order</button></>}{order.status === "PAID" && <><h2>All the experience.<br /><em>None of the expense.</em></h2><p>Payment and inventory were confirmed by the demo service. Your regular storefront account and orders are separate.</p><button className="demo-button" onClick={() => setView("collection")}>Explore again</button></>}{order.status === "CANCELLED" && <button className="demo-button" onClick={() => setView("collection")}>Return to the collection</button>}</aside></section>}
      {view === "history" && <section className="demo-history"><p className="demo-kicker">JUST YOUR DEMONSTRATIONS</p><h1>Your demo orders.</h1><p>{DEMO_NOTICE} History belongs to this private browser session and expires with its access.</p>{history?.orders.length ? history.orders.map(o => <button key={o.id} className="demo-history-row" disabled={busy} onClick={() => void action(async () => { await refreshOrder(o.id); })}><span>DEMO {o.id.slice(0, 8).toUpperCase()}<small>{new Date(o.createdAt).toLocaleDateString("en-IN")}</small></span><span>{o.status.replaceAll("_", " ")}</span><strong>{money(o.totalMinor)}</strong></button>) : <div className="demo-empty"><h2>Your story starts with a find.</h2><p>Once you create a demo order, it will appear here.</p><button className="demo-button" onClick={() => setView("collection")}>Explore the collection</button></div>}</section>}
    </main>
    <footer className="demo-footer container"><div><p className="demo-kicker">COMMERCEHUB / A DEMONSTRATION IN DETAIL</p><p>{DEMO_NOTICE}</p></div>{session ? <button disabled={busy} onClick={() => void action(async () => { await api("/session", {}, "DELETE"); current.current = null; setSession(null); setProducts([]); setSelected([]); setCart(null); setOrder(null); setHistory(null); setUncertain(false); key.current = null; setView("collection"); setNotice("Demo session ended. Your next session will have a fresh synthetic collection; previous receipts remain unchanged."); })}>End private demo session</button> : <span>No registration. No personal details.</span>}</footer>
  </div>;
}
