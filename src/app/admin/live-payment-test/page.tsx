import { Suspense } from "react";
import { connection } from "next/server";
import { headers } from "next/headers";
import Link from "next/link";
import { ownerTestCustomer, OwnerTestError } from "@/lib/payments/owner-test-server";
import { currentCustomerSession } from "@/lib/auth/session";
import { CustomerArea } from "@/components/customer-area";
import { OwnerLiveTest } from "@/components/owner-live-test";
export const metadata = { title: "Controlled Live test — CommerceHub", robots: { index: false, follow: false } };
async function Details() {
  await connection();
  let session: Awaited<ReturnType<typeof currentCustomerSession>> = null;
  let failure = "Verified OWNER access is required. Please retry later if your session is valid.";
  try {
    const user = await ownerTestCustomer(await headers()); session = await currentCustomerSession();
    if (!session || session.user.id !== user.id) throw new OwnerTestError("Sign in required.", 401);
  } catch (e) { if (e instanceof OwnerTestError && e.status < 500) failure = e.message; session = null; }
  if (!session) return <section className="commerce-panel"><h1>Controlled test unavailable</h1><p>{failure}</p><Link href="/login" className="text-link">Sign in</Link></section>;
  return <CustomerArea ownerId={session.user.id} sessionId={session.sessionId}><OwnerLiveTest /></CustomerArea>;
}
export default function OwnerLiveTestPage() { return <main className="container commerce-page"><nav className="commerce-nav"><Link href="/admin">Back to administration</Link><Link href="/">Storefront</Link></nav><Suspense fallback={<p role="status">Checking verified OWNER access…</p>}><Details /></Suspense></main>; }
