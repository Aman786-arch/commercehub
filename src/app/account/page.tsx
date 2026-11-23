import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Brand } from "@/components/brand";
import { LogoutButton } from "@/components/logout-button";
import { currentCustomerSession } from "@/lib/auth/session";
import { getPrisma } from "@/lib/prisma";
import { CustomerArea } from "@/components/customer-area";
import { adminRepository } from "@/lib/admin/server";

export const metadata = { title: "Your account — CommerceHub", robots: { index: false, follow: false } };
async function AccountDetails() {
  await connection();
  let session;
  try { session = await currentCustomerSession(); } catch {
    return <p role="alert" className="auth-error">Account access is temporarily unavailable. Please try again later.</p>;
  }
  if (!session) redirect("/login");
  const user = session.user;
  let addresses = null;
  try { addresses = await getPrisma().address.findMany({ where: { userId: user.id }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 20, select: { id: true, fullName: true, line1: true, line2: true, city: true, region: true, postalCode: true, country: true } }); } catch { /* Explicit unavailable state below. */ }
  const staff = process.env.COMMERCEHUB_ADMIN_ENABLED === "true" && user.emailVerified ? await adminRepository().session(user.id).catch(() => null) : null;
  return <CustomerArea ownerId={user.id} sessionId={session.sessionId}><p className="eyebrow">YOUR COMMERCEHUB</p><h1>Hello, {user.name}.</h1><p className="auth-intro">Your personal corner of CommerceHub.</p><dl className="account-details"><div><dt>Email</dt><dd>{user.email}</dd></div><div><dt>Email status</dt><dd>{user.emailVerified ? "Verified" : <Link href="/verify-email">Not verified — verify your email</Link>}</dd></div></dl><p><Link className="text-link" href="/orders">View your orders</Link> · <Link className="text-link" href="/cart">Your saved bag</Link>{staff && <> · <Link className="text-link" href="/admin">Storefront administration</Link></>}</p><section className="account-addresses" aria-labelledby="saved-addresses"><h2 id="saved-addresses">Saved delivery addresses</h2>{addresses === null ? <p role="alert">Saved addresses are temporarily unavailable.</p> : addresses.length ? addresses.map(a => <address key={a.id}><strong>{a.fullName}</strong><br />{a.line1}{a.line2 && <><br />{a.line2}</>}<br />{a.city}, {a.region} {a.postalCode}<br />{a.country}</address>) : <p>You have no saved addresses. Addresses saved during checkout will appear here.</p>}<p>Past orders retain their original delivery snapshot.</p></section><p className="auth-help">Checkout prepares pending orders only. Payments and fulfillment are not enabled.</p><LogoutButton /></CustomerArea>;
}
export default function Account() {
  return <main className="auth-page"><Brand /><section className="auth-panel"><Suspense fallback={<p role="status">Loading your account…</p>}><AccountDetails /></Suspense></section><Link href="/" className="text-link">Back to the collection</Link></main>;
}
