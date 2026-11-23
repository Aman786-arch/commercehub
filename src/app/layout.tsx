import type { Metadata } from "next";
import { Cormorant_Garamond, Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { StorefrontProviders } from "@/components/storefront-providers";
import { Suspense } from "react";
import { Brand } from "@/components/brand";
import { publicDeployment } from "@/lib/deployment-policy";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const editorial = Cormorant_Garamond({
  variable: "--font-editorial",
  subsets: ["latin"],
  weight: ["400", "500"],
  style: ["normal", "italic"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "CommerceHub — Good things. Everyday.",
  description:
    "Discover a considered collection of home, style, tech, and outdoor essentials. Explore the CommerceHub demo storefront.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${editorial.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col"><Suspense fallback={<main className="container commerce-page"><Brand /><p role="status" className="commerce-loading">Preparing CommerceHub...</p></main>}><StorefrontProviders portfolio={publicDeployment(process.env)}>{children}</StorefrontProviders></Suspense></body>
    </html>
  );
}
