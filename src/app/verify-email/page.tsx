import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Brand } from "@/components/brand";
import { VerifyEmailForm } from "@/components/verify-email-form";
import { currentCustomer } from "@/lib/auth/session";

export const metadata = { title: "Verify your email — CommerceHub", robots: { index: false, follow: false } };
async function Verification() {
  await connection();
  let user;
  try { user = await currentCustomer(); } catch {
    return <p role="alert" className="auth-error">Email verification is temporarily unavailable. Please try again shortly.</p>;
  }
  if (!user) redirect("/login");
  return <><p className="eyebrow">YOUR COMMERCEHUB</p><h1>{user.emailVerified ? "You're all set." : "A little peace of mind."}</h1>
    <p className="auth-intro">{user.emailVerified ? "Your email is verified." : `Verify ${user.email} to confirm this address belongs to you.`}</p>
    {!user.emailVerified && <VerifyEmailForm />}
    <Link className="text-link" href="/account">Back to your account</Link></>;
}
export default function VerifyEmail() {
  return <main className="auth-page"><Brand /><section className="auth-panel"><Suspense fallback={<p role="status">Loading verification...</p>}><Verification /></Suspense></section><Link href="/" className="text-link">Back to the collection</Link></main>;
}
