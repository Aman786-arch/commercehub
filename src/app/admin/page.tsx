import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { currentCustomerSession } from "@/lib/auth/session";
import { assertAdminRuntime } from "@/lib/admin/policy";
import { adminRepository } from "@/lib/admin/server";
import { Brand } from "@/components/brand";
import { CustomerArea } from "@/components/customer-area";
import { AdminDashboard } from "@/components/admin-dashboard";
import "./admin.css";
export const metadata = { title: "Administration — CommerceHub", robots: { index: false, follow: false }, referrer: "no-referrer" as const };
async function Workspace() {
  await connection();
  try { assertAdminRuntime(process.env); } catch { return <section className="admin-gate"><h1>Administration is unavailable.</h1><p>Staff administration has not been enabled on this storefront.</p><Link href="/">Return to the collection</Link></section>; }
  let session; try { session = await currentCustomerSession(); } catch { return <p role="alert">Secure account access is temporarily unavailable.</p>; }
  if (!session) redirect("/login");
  if (!session.user.emailVerified) return <p role="alert">Verify your staff email before accessing administration.</p>;
  let membership; try { membership = await adminRepository().session(session.user.id); } catch { return <p role="alert">Staff access is required or administration is temporarily unavailable.</p>; }
  return <CustomerArea ownerId={session.user.id} sessionId={session.sessionId}><AdminDashboard initialRole={membership.role} sessionId={session.sessionId} /></CustomerArea>;
}
export default function AdminPage() {
  return <main className="admin-page"><header className="admin-top"><Brand /><Link href="/">View storefront</Link><Link href="/account">Your account</Link></header><Suspense fallback={<p role="status">Checking staff access…</p>}><Workspace /></Suspense></main>;
}
