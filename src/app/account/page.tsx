import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { currentCustomerSession } from "@/lib/auth/session";
import { getPrisma } from "@/lib/prisma";
import { CustomerArea } from "@/components/customer-area";
import { adminRepository } from "@/lib/admin/server";
import { AccountLayout, AccountSkeleton, type AccountSection } from "@/components/account-layout";
import { AccountPanels } from "@/components/account-panels";
import { getAccountHistory } from "@/lib/server/account";
import "./account.css";

export const metadata = { title: "Your account — CommerceHub", robots: { index: false, follow: false } };
type Props = { searchParams: Promise<{ section?: string }> };
async function AccountDetails({ searchParams }: Props) {
  await connection();
  let session;
  try { session = await currentCustomerSession(); } catch {
    return <p role="alert" className="auth-error">Account access is temporarily unavailable. Please try again later.</p>;
  }
  if (!session) redirect("/login");
  const user = session.user;
  const requested = (await searchParams).section;
  const section: AccountSection = requested === "profile" || requested === "addresses" ? requested : "overview";
  const history = section === "overview" ? await getAccountHistory(user.id).catch(() => null) : null;
  const orders = history?.orders.slice(0, 5) ?? null;
  let addresses = null;
  try { addresses = await getPrisma().address.findMany({ where: { userId: user.id }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 20, select: { id: true, fullName: true, line1: true, line2: true, city: true, region: true, postalCode: true, country: true } }); } catch { /* Explicit unavailable state below. */ }
  const staff = process.env.COMMERCEHUB_ADMIN_ENABLED === "true" && user.emailVerified ? await adminRepository().session(user.id).catch(() => null) : null;
  return <CustomerArea ownerId={user.id} sessionId={session.sessionId}><AccountLayout name={user.name} active={section} staff={!!staff}><AccountPanels section={section} user={{ name: user.name, email: user.email, emailVerified: user.emailVerified }} addresses={addresses} orders={orders} />{section === "addresses" && addresses?.length === 20 && <p className="account-footnote">Showing your 20 most recently saved addresses.</p>}</AccountLayout></CustomerArea>;
}
export default function Account(props: Props) {
  return <Suspense fallback={<AccountSkeleton />}><AccountDetails {...props} /></Suspense>;
}
