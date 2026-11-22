"use client";
import Link from "next/link";
import { showVerification, type CustomerSession } from "@/lib/auth/navigation";
import { useCustomerSession } from "./customer-session";

export function VerificationNotice({ initialSession }: { initialSession: CustomerSession }) {
  const { session, checkedPath, dismissed, dismiss } = useCustomerSession();
  const current = checkedPath === null ? initialSession : session;
  if (!showVerification(current, dismissed)) return null;
  return <aside className="verification-notice container" aria-label="Email verification reminder">
    <p><strong>Make yourself at home.</strong> Verify your email to keep your account ready for what comes next.</p>
    <Link href="/verify-email" className="text-link">Verify email</Link>
    <button type="button" className="icon-button" aria-label="Dismiss email verification reminder for this sign-in session" onClick={() => dismiss(current!.sessionId)}>&times;</button>
  </aside>;
}
