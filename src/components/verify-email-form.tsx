"use client";
import { useState, type FormEvent } from "react";
import { useCustomerSession } from "./customer-session";
import { useHydrated } from "./use-hydrated";

export function VerifyEmailForm() {
  const { complete } = useCustomerSession();
  const hydrated = useHydrated();
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [retryAt, setRetryAt] = useState(0);
  async function submit(resend: boolean) {
    setBusy(true); setError(""); setMessage("");
    try {
      if (resend && Date.now() < retryAt) { setError("Please wait before requesting another code."); return; }
      const response = await fetch(`/api/auth/email-otp/${resend ? "send-verification-otp" : "verify-email"}`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(resend ? {} : { otp }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (resend && response.status === 429) setRetryAt(Date.now() + Number(response.headers.get("retry-after") ?? "60") * 1000);
        setError(result.error ?? "Unable to complete verification."); return;
      }
      if (resend) {
        setRetryAt(Date.now() + 60_000);
        setMessage(result.message);
      } else {
        setOtp(""); await complete("verify");
      }
    } catch { setError("Unable to connect. Please try again shortly."); }
    finally { setBusy(false); }
  }
  return <form className="auth-form" method="post" data-auth-ready={hydrated} onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void submit(false); }}>
    <label>Verification code<input value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))} name="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} required aria-describedby="otp-help" /></label>
    <p className="auth-help" id="otp-help">Enter the six-digit code from your email. Codes expire after five minutes. Use the latest code; requesting another replaces the previous code.</p>
    {error && <p role="alert" className="auth-error">{error}</p>}
    {message && <p role="status" className="auth-success">{message}</p>}
    <button className="button button-dark" disabled={busy || !hydrated} type="submit">{busy ? "Please wait..." : "Verify email"}</button>
    <button className="text-link" disabled={busy} type="button" onClick={() => void submit(true)}>Send a new code</button>
    <p className="auth-help">Wait at least 60 seconds between requests. There is a limit of five emails per hour.</p>
  </form>;
}
