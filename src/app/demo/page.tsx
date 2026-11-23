import type { Metadata } from "next";
import { DemoExperience } from "@/components/demo-experience";
import "./demo.css";
export const metadata: Metadata = { title: "The checkout atelier — CommerceHub Demo", description: "Explore a private, synthetic collection and experience Razorpay Test Mode checkout. No real money charged.", robots: { index: false, follow: false } };
export default function DemoPage() { return <DemoExperience />; }
