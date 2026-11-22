"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Icon } from "./icon";
import { submitCustomerAuth } from "@/lib/auth/form";
import { useCustomerSession } from "./customer-session";
import { authPageDestination } from "@/lib/auth/navigation";
import { usePathname } from "next/navigation";
import { useHydrated } from "./use-hydrated";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { complete, session, checkedPath, notice } = useCustomerSession();
  const pathname = usePathname();
  useEffect(() => {
    if (checkedPath === pathname && authPageDestination(session)) void complete("login");
  }, [checkedPath, pathname, session, complete]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [codeMode, setCodeMode] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [codeMessage, setCodeMessage] = useState("");
  const [retryAt, setRetryAt] = useState(0);
  const register = mode === "register";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true); setError("");
    try {
      if (codeMode) {
        const response = await fetch(`/api/auth/${codeSent ? "sign-in/email-otp" : "email-otp/request-sign-in"}`, {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: data.get("email"), ...(codeSent ? { otp: data.get("otp") } : {}) }),
        });
        const result = await response.json();
        if (!response.ok) { setError(result.error ?? "Unable to complete this request."); return; }
        if (codeSent) { form.reset(); await complete("login"); }
        else { setCodeSent(true); setRetryAt(Date.now() + 60_000); setCodeMessage(result.message); }
        return;
      }
      const error = await submitCustomerAuth(mode, {
        email: data.get("email"), password: data.get("password"), ...(register ? { name: data.get("name") } : {}),
      }, {
        request: fetch, reset: () => form.reset(), router, complete,
      });
      if (error) setError(error);
    } catch { setError("Unable to connect. Please try again shortly."); }
    finally { setBusy(false); }
  }
  return <form className="auth-form" method="post" data-auth-ready={hydrated} onSubmit={submit}>
    {!register && notice && <p role="status" className="auth-success">{notice}</p>}
    {register && <label>Your name<input name="name" autoComplete="name" required maxLength={100} /></label>}
    <label>Email address<input name="email" type="email" autoComplete="email" required readOnly={codeMode && codeSent} maxLength={254} spellCheck={false} autoCapitalize="none" /></label>
    {!codeMode && <><label>Password<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} required minLength={15} maxLength={128} aria-describedby="password-help" /></label>
    <p id="password-help" className="auth-help">Use a unique passphrase of 15–128 characters. Spaces are welcome.</p></>}
    {codeMode && <p className="auth-help">Email codes are available for verified accounts. If you have not verified your email, use your password first.</p>}
    {codeMode && codeSent && <label>Sign-in code<input name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required aria-describedby="code-help" /><span id="code-help" className="auth-help">Enter the latest six-digit code. It expires in five minutes.</span></label>}
    {codeMode && codeMessage && <p role="status" className="auth-success">{codeMessage}</p>}
    {error && <p role="alert" className="auth-error">{error}</p>}
    <button disabled={busy || !hydrated} className="button button-dark" type="submit">{busy ? "Please wait…" : register ? "Create your account" : codeMode && !codeSent ? "Send sign-in code" : "Sign in"}<Icon name="arrow" /></button>
    {codeMode && codeSent && <button type="button" className="text-link" disabled={busy} onClick={async (event) => {
      if (Date.now() < retryAt) { setError("Please wait at least 60 seconds before requesting another code."); return; }
      const email = new FormData(event.currentTarget.form!).get("email");
      setBusy(true); setError("");
      try {
        const response = await fetch("/api/auth/email-otp/request-sign-in", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
        const result = await response.json();
        if (response.ok) { setRetryAt(Date.now() + 60_000); setCodeMessage(result.message); }
        else { if (response.status === 429) setRetryAt(Date.now() + Number(response.headers.get("retry-after") ?? 60) * 1000); setError(result.error); }
      } catch { setError("Unable to connect. Please try again shortly."); } finally { setBusy(false); }
    }}>Send a new sign-in code</button>}
    {!register && <button type="button" className="text-link" disabled={busy} onClick={() => { setCodeMode(!codeMode); setCodeSent(false); setCodeMessage(""); setError(""); }}>{codeMode ? "Use email and password" : "Sign in with email code"}</button>}
    <p className="auth-switch">{register ? "Already have an account?" : "New to CommerceHub?"} <Link href={register ? "/login" : "/register"}>{register ? "Sign in" : "Create an account"}</Link></p>
  </form>;
}
