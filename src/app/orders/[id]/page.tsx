import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { currentCustomerSession } from "@/lib/auth/session";
import { prismaOrderStore } from "@/lib/orders/prisma-store";
import { ownedOrder } from "@/lib/orders/service";
import { OrderError } from "@/lib/orders/policy";
import { isUuid } from "@/lib/cart/policy";
import { formatPrice } from "@/lib/catalog";
import { CommerceShell } from "@/components/commerce-shell";
import { CustomerArea } from "@/components/customer-area";
import { OrderTotals } from "@/components/order-summary";
import { CancelOrder } from "@/components/order-actions";

export const metadata = { title: "Order details — CommerceHub", robots: { index: false, follow: false } };
async function Details({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  let session; try { session = await currentCustomerSession(); } catch { return <p role="alert">Orders are temporarily unavailable.</p>; }
  if (!session) redirect("/login");
  const { id } = await params; if (!isUuid(id)) notFound();
  let order;
  try { order = await ownedOrder(prismaOrderStore, session.user.id, id); }
  catch (error) { if (error instanceof OrderError && error.status === 404) notFound(); return <CustomerArea ownerId={session.user.id} sessionId={session.sessionId}><p role="alert">This order is temporarily unavailable. Please retry shortly.</p></CustomerArea>; }
  return <CustomerArea ownerId={session.user.id} sessionId={session.sessionId}><header className="commerce-heading"><p className="eyebrow">YOUR COMMERCEHUB</p><h1>Order {order.id.slice(0, 8).toUpperCase()}.</h1><p className="order-status">{order.status.replaceAll("_", " ")}</p><p>{order.status === "PENDING_PAYMENT" ? "No payment has been taken. Your bag is unchanged and stock is not reserved." : order.status === "CANCELLED" ? "This pending order was cancelled. No payment was taken and your bag is unchanged." : "Your order record."}</p></header>
    <div className="checkout-grid"><section className="commerce-panel"><h2>Order details</h2><div className="order-lines">{order.items.map(item => <article className="order-line" key={item.variantId}><Image src={item.imageUrl} alt={item.imageAlt} width={64} height={72} /><div><h3>{item.productName}</h3><p>{item.variantName} · {item.sku}</p><p>Quantity {item.quantity} · {formatPrice(item.unitPriceMinor, item.currency)} each</p></div><strong>{formatPrice(item.lineTotalMinor, item.currency)}</strong></article>)}</div><OrderTotals quote={order} /><p className="auth-help">These are stored order snapshots. Shipping and tax follow the foundation preview policy; payment and fulfillment are not enabled.</p></section>
    <aside className="commerce-panel"><h2>Contact & shipping</h2><address className="order-address">{order.shipping.fullName}<br />{order.shipping.line1}<br />{order.shipping.line2 && <>{order.shipping.line2}<br /></>}{order.shipping.city}, {order.shipping.region} {order.shipping.postalCode}<br />{order.shipping.country}</address><p className="order-contact">{order.contactEmail}<br />{order.contactPhone}</p><p className="auth-help">Pending-payment deadline: {new Date(order.expiresAt).toLocaleString("en-US", { timeZone: "UTC" })} UTC.</p>{order.status === "PENDING_PAYMENT" && <CancelOrder id={order.id} />}<Link href="/orders" className="continue-link">All orders</Link><Link href="/cart" className="continue-link">Return to your unchanged bag</Link></aside></div>
  </CustomerArea>;
}
export default function OrderPage({ params }: { params: Promise<{ id: string }> }) { return <CommerceShell><Suspense fallback={<p role="status">Loading your order...</p>}><Details params={params} /></Suspense></CommerceShell>; }
