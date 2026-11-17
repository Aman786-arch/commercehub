import Link from "next/link";
import { Brand } from "@/components/brand";
import { AuthForm } from "@/components/auth-form";

export const metadata = { title: "Create an account — CommerceHub" };
export default function Register() {
  return <main className="auth-page"><Brand /><section className="auth-panel"><p className="eyebrow">GOOD THINGS START HERE</p><h1>Make yourself at home.</h1><p className="auth-intro">Create your customer account. Email verification and password recovery are coming in the next phase.</p><AuthForm mode="register" /></section><Link className="text-link" href="/">Back to the collection</Link></main>;
}
