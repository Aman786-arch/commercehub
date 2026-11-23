import type { Metadata } from "next";
import { DemoExperience } from "@/components/demo-experience";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { DEMO_CHECKOUT_URL } from "@/lib/demo-link";
import "./demo.css";
export const metadata: Metadata = { title: "The checkout atelier — CommerceHub Demo", description: "Explore a private, synthetic collection and experience Razorpay Test Mode checkout. No real money charged.", robots: { index: false, follow: false } };
export default async function DemoPage() {
    await connection();
    if (process.env.VERCEL === "1") redirect(DEMO_CHECKOUT_URL);
    return <DemoExperience />;
}
