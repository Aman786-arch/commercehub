import Link from "next/link";
import { Brand } from "@/components/brand";
import { AuthEntry } from "@/components/auth-entry";
import { Suspense } from "react";

export const metadata = { title: "Create an account — CommerceHub" };
export default function Register() {
  return <main className="auth-page"><Brand /><section className="auth-panel"><p className="eyebrow">GOOD THINGS START HERE</p><h1>Make yourself at home.</h1><p className="auth-intro">Create your customer account. We will send a verification code to your email. Then sign in with your password to verify it. Password recovery is coming in a later phase.</p><Suspense fallback={<p role="status">Checking your session...</p>}><AuthEntry mode="register" /></Suspense></section><Link className="text-link" href="/">Back to the collection</Link></main>;
}
