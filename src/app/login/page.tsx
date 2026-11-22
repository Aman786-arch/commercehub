import Link from "next/link";
import { Brand } from "@/components/brand";
import { AuthEntry } from "@/components/auth-entry";
import { Suspense } from "react";

export const metadata = { title: "Sign in — CommerceHub" };
export default function Login() {
  return <main className="auth-page"><Brand /><section className="auth-panel"><p className="eyebrow">YOUR EVERYDAY, TOGETHER</p><h1>Welcome back.</h1><p className="auth-intro">A little space for your CommerceHub account.</p><Suspense fallback={<p role="status">Checking your session...</p>}><AuthEntry mode="login" /></Suspense></section><Link className="text-link" href="/">Back to the collection</Link></main>;
}
