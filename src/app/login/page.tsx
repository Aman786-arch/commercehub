import Link from "next/link";
import { Brand } from "@/components/brand";
import { AuthForm } from "@/components/auth-form";

export const metadata = { title: "Sign in — CommerceHub" };
export default function Login() {
  return <main className="auth-page"><Brand /><section className="auth-panel"><p className="eyebrow">YOUR EVERYDAY, TOGETHER</p><h1>Welcome back.</h1><p className="auth-intro">A little space for your CommerceHub account.</p><AuthForm mode="login" /></section><Link className="text-link" href="/">Back to the collection</Link></main>;
}
