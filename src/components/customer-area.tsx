"use client";
import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useCustomerSession } from "./customer-session";

/** Never render private SSR snapshots under a different/unconfirmed session. */
export function CustomerArea({ ownerId, sessionId, children }: { ownerId: string; sessionId: string; children: ReactNode }) {
  const { session, checkedPath } = useCustomerSession(); const router = useRouter();
  const sameSession = session?.user.id === ownerId && session.sessionId === sessionId;
  const matches = checkedPath !== null && sameSession;
  useEffect(() => {
    if (checkedPath === null || matches || !session) return;
    // The root session provider owns the single expired-session redirect.
    router.refresh();
  }, [checkedPath, matches, session, router]);
  // Preserve same-session form edits during focus checks without displaying
  // them. A confirmed account/session switch unmounts and discards the view.
  return <>{!matches && <p role="status" className="commerce-loading">Checking your secure session...</p>}{sameSession && <div hidden={!matches} inert={!matches}>{children}</div>}</>;
}
