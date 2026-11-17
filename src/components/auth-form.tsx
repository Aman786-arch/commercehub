"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Icon } from "./icon";
import { submitCustomerAuth } from "@/lib/auth/form";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const register = mode === "register";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true); setError("");
    try {
      const error = await submitCustomerAuth(mode, {
        email: data.get("email"), password: data.get("password"), ...(register ? { name: data.get("name") } : {}),
      }, {
        request: fetch, reset: () => form.reset(), router,
      });
      if (error) setError(error);
    } catch { setError("Unable to connect. Please try again shortly."); }
    finally { setBusy(false); }
  }
  return <form className="auth-form" onSubmit={submit}>
    {register && <label>Your name<input name="name" autoComplete="name" required maxLength={100} /></label>}
    <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} spellCheck={false} autoCapitalize="none" /></label>
    <label>Password<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} required minLength={15} maxLength={128} aria-describedby="password-help" /></label>
    <p id="password-help" className="auth-help">Use a unique passphrase of 15–128 characters. Spaces are welcome.</p>
    {error && <p role="alert" className="auth-error">{error}</p>}
    <button disabled={busy} className="button button-dark" type="submit">{busy ? "Please wait…" : register ? "Create your account" : "Sign in"}<Icon name="arrow" /></button>
    <p className="auth-switch">{register ? "Already have an account?" : "New to CommerceHub?"} <Link href={register ? "/login" : "/register"}>{register ? "Sign in" : "Create an account"}</Link></p>
  </form>;
}
