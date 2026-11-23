import Link from "next/link";
import type { ReactNode } from "react";
import { Brand } from "./brand";
import { Icon, type IconName } from "./icon";
import { LogoutButton } from "./logout-button";

export type AccountSection = "overview" | "orders" | "profile" | "addresses";
export const accountSections: { id: AccountSection; label: string; href: string; icon: IconName }[] = [
  { id: "overview", label: "Overview", href: "/account", icon: "user" },
  { id: "orders", label: "Orders", href: "/orders", icon: "bag" },
  { id: "profile", label: "Profile", href: "/account?section=profile", icon: "user" },
  { id: "addresses", label: "Addresses", href: "/account?section=addresses", icon: "truck" },
];
export function AccountLayout({ name, active, staff = false, children }: { name: string; active: AccountSection; staff?: boolean; children: ReactNode }) {
  return <div className="account-page"><header className="account-topbar"><Brand /><Link className="text-link" href="/">Back to collection <Icon name="arrow" /></Link></header><div className="account-layout"><aside className="account-sidebar"><div className="account-identity"><span className="account-monogram" aria-hidden="true">{name.trim().slice(0, 1).toUpperCase()}</span><div><span className="account-caption">MY ACCOUNT</span><p>{name}</p></div></div><nav aria-label="My account">{accountSections.map(item => <Link key={item.id} href={item.href} aria-current={active === item.id ? "page" : undefined}><Icon name={item.icon} /><span>{item.label}</span><Icon name="arrow" /></Link>)}</nav><div className="account-sidebar-bottom"><Link href="/cart"><Icon name="bag" /> Your saved bag</Link>{staff && <Link href="/admin"><Icon name="shield" /> Storefront administration</Link>}<LogoutButton /></div></aside><main id="main" className="account-content">{children}</main></div><footer className="account-footer"><span>Considered, always.</span><span>CommerceHub · Your personal edit</span></footer></div>;
}
export function AccountSkeleton() {
  return <div className="account-skeleton" role="status" aria-label="Loading your account"><span className="sr-only">Loading your account…</span><div /><div /><div /><div /></div>;
}
