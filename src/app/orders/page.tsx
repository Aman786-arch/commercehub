import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { currentCustomerSession } from "@/lib/auth/session";
import { getAccountHistory } from "@/lib/server/account";
import { isUuid } from "@/lib/cart/policy";
import { AccountLayout, AccountSkeleton } from "@/components/account-layout";
import { AccountOrderList } from "@/components/account-panels";
import "../account/account.css";
import { CustomerArea } from "@/components/customer-area";

export const metadata = { title: "Your orders — CommerceHub", robots: { index: false, follow: false } };
async function History({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) {
  await connection();
  let session; try { session = await currentCustomerSession(); } catch { return <p role="alert">Orders are temporarily unavailable.</p>; }
  if (!session) redirect("/login");
  const { cursor } = await searchParams;
  let history;
  try { if (cursor && !isUuid(cursor)) throw new Error("Invalid cursor"); history = await getAccountHistory(session.user.id, cursor); }
  catch { return <CustomerArea ownerId={session.user.id} sessionId={session.sessionId}><p role="alert">We couldn’t load this order page. Please try again.</p><Link href="/orders">Return to order history</Link></CustomerArea>; }
  return <CustomerArea ownerId={session.user.id} sessionId={session.sessionId}><AccountLayout name={session.user.name} active="orders"><header className="account-heading"><p className="eyebrow">YOUR PERSONAL EDIT</p><h1>Your orders.</h1><p>Every order, with its original details and currency.</p></header><section className="account-panel" aria-label="Order history"><AccountOrderList orders={history.orders} /><nav className="account-pagination" aria-label="Order history pages">{cursor ? <Link className="text-link" href="/orders">Latest orders</Link> : <span />}{history.nextCursor && <Link className="text-link" href={"/orders?cursor=" + history.nextCursor}>Older orders →</Link>}</nav></section><p className="account-policy">Pending orders do not reserve stock or take a payment. Existing paid order snapshots remain unchanged.</p></AccountLayout></CustomerArea>;
}
export default function OrdersPage({ searchParams }: { searchParams: Promise<{ cursor?: string }> }) { return <Suspense fallback={<AccountSkeleton />}><History searchParams={searchParams} /></Suspense>; }
