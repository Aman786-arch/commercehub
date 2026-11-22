import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { currentCustomerSession } from "@/lib/auth/session";
import { CommerceShell } from "@/components/commerce-shell";
import { CustomerArea } from "@/components/customer-area";
import { CheckoutForm } from "@/components/checkout-form";

export const metadata = { title: "Checkout — CommerceHub", robots: { index: false, follow: false } };
async function Checkout() {
  await connection();
  let session;
  try { session = await currentCustomerSession(); } catch { return <p role="alert">Checkout is temporarily unavailable. Please try again shortly.</p>; }
  if (!session) redirect("/login");
  return <CustomerArea ownerId={session.user.id} sessionId={session.sessionId}><CheckoutForm /></CustomerArea>;
}
export default function CheckoutPage() { return <CommerceShell><Suspense fallback={<p role="status">Preparing secure checkout...</p>}><Checkout /></Suspense></CommerceShell>; }
