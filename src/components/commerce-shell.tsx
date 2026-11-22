import Link from "next/link";
import type { ReactNode } from "react";
import { Brand } from "./brand";

export function CommerceShell({ children }: { children: ReactNode }) {
  return <main className="container commerce-page"><nav className="commerce-nav" aria-label="Customer navigation"><Brand /><div><Link href="/cart">Bag</Link><Link href="/orders">Orders</Link><Link href="/account">Account</Link></div></nav>{children}</main>;
}
