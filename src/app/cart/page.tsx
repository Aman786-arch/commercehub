import Link from "next/link";
import { Brand } from "@/components/brand";
import { CartContents } from "@/components/cart-contents";

export const metadata = { title: "Your bag — CommerceHub", robots: { index: false, follow: false } };
export default function CartPage() {
  return <main className="container cart-page"><nav className="cart-page-nav" aria-label="Bag navigation"><Brand /><Link href="/account" className="text-link">Account</Link></nav>
    <section className="cart-page-panel" aria-labelledby="cart-title"><p className="eyebrow">A LITTLE ROOM FOR GOOD THINGS</p><h1 id="cart-title">Your good finds.</h1><CartContents /></section></main>;
}
