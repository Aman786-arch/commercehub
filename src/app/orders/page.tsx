import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { currentCustomerSession } from "@/lib/auth/session";
import { prismaOrderStore } from "@/lib/orders/prisma-store";
import { isUuid } from "@/lib/cart/policy";
import { formatPrice } from "@/lib/catalog";
import { CommerceShell } from "@/components/commerce-shell";
import { CustomerArea } from "@/components/customer-area";

export const metadata = { title: "Your orders — CommerceHub", robots: { index: false, follow: false } };
async function History({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  await connection();
  let session; try { session = await currentCustomerSession(); } catch { return <p role="alert">Orders are temporarily unavailable.</p>; }
  if (!session) redirect("/login");
  const { cursor } = await searchParams;
  let history;
  try { if (cursor && !isUuid(cursor)) throw new Error("Invalid cursor"); history = await prismaOrderStore.history(session.user.id, cursor); }
  catch { return <CustomerArea ownerId={session.user.id} sessionId={session.sessionId}><p role="alert">We couldn’t load this order page. Please try again.</p><Link href="/orders">Return to order history</Link></CustomerArea>; }
  return <CustomerArea ownerId={session.user.id} sessionId={session.sessionId}><header className="commerce-heading"><p className="eyebrow">YOUR COMMERCEHUB</p><h1>Your orders.</h1><p>Pending orders do not reserve stock or take a payment.</p></header><section className="commerce-panel">
    {history.orders.length ? <div className="order-history">{history.orders.map(order => <Link key={order.id} href={`/orders/${order.id}`} className="order-history-row"><span><strong>Order {order.id.slice(0, 8).toUpperCase()}</strong><small>{new Date(order.createdAt).toLocaleDateString("en-US", { timeZone: "UTC" })}</small></span><span className="order-status">{order.status.replaceAll("_", " ")}</span><strong>{formatPrice(order.totalMinor, order.currency)}</strong></Link>)}</div> : <p>No orders yet. Your next good find is waiting.</p>}
    {history.nextCursor && <Link className="text-link" href={`/orders?cursor=${history.nextCursor}`}>Older orders</Link>}<Link className="continue-link" href="/">Back to the collection</Link>
  </section></CustomerArea>;
}
export default function OrdersPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) { return <CommerceShell><Suspense fallback={<p role="status">Loading your orders...</p>}><History searchParams={searchParams} /></Suspense></CommerceShell>; }
