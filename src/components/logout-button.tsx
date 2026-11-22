"use client";
import { useState } from "react";
import { useCustomerSession } from "./customer-session";

export function LogoutButton() {
  const { complete } = useCustomerSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <div><button className="button button-dark" disabled={busy} onClick={async () => {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok) throw new Error("Logout failed");
      await complete("logout");
    } catch { setError("Unable to sign out. Please try again."); setBusy(false); }
  }}>{busy ? "Signing out…" : "Sign out"}</button>{error && <p role="alert" className="auth-error">{error}</p>}</div>;
}
