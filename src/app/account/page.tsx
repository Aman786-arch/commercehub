import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Brand } from "@/components/brand";
import { LogoutButton } from "@/components/logout-button";
import { currentCustomer } from "@/lib/auth/session";

export const metadata = { title: "Your account — CommerceHub", robots: { index: false, follow: false } };
async function AccountDetails() {
  await connection();
  let user;
  try { user = await currentCustomer(); } catch {
    return <p role="alert" className="auth-error">Account access is temporarily unavailable. Please try again later.</p>;
  }
  if (!user) redirect("/login");
  return <><p className="eyebrow">YOUR COMMERCEHUB</p><h1>Hello, {user.name}.</h1><p className="auth-intro">Your personal corner of CommerceHub.</p><dl className="account-details"><div><dt>Email</dt><dd>{user.email}</dd></div><div><dt>Email status</dt><dd>{user.emailVerified ? "Verified" : <Link href="/verify-email">Not verified — verify your email</Link>}</dd></div></dl><p><Link className="text-link" href="/orders">View your orders</Link> · <Link className="text-link" href="/cart">Your saved bag</Link></p><p className="auth-help">Checkout prepares pending orders only. Payments and fulfillment are not enabled.</p><LogoutButton /></>;
}
export default function Account() {
  return <main className="auth-page"><Brand /><section className="auth-panel"><Suspense fallback={<p role="status">Loading your account…</p>}><AccountDetails /></Suspense></section><Link href="/" className="text-link">Back to the collection</Link></main>;
}
