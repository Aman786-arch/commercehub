"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useCustomerSession } from "./customer-session";

export function CancelOrder({ id }: { id: string }) {
  const { session, checkedPath } = useCustomerSession(); const router = useRouter(); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  return <div><button type="button" className="button button-dark" disabled={busy || !session || checkedPath === null} onClick={async () => {
    if (!session) return; setBusy(true); setError("");
    try {
      const response = await fetch(`/api/orders/${id}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-Checkout-Session": session.sessionId }, body: JSON.stringify({ action: "cancel" }) });
      const result = await response.json(); if (!response.ok) { setError(result.error ?? "Unable to cancel the order."); return; }
      router.refresh();
    } catch { setError("Cancellation could not be confirmed. Refresh your order and retry if it is still pending."); }
    finally { setBusy(false); }
  }}>{busy ? "Please wait..." : "Cancel pending order"}</button>{error && <p role="alert" className="auth-error">{error}</p>}</div>;
}
