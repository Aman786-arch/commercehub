"use client";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { BrowsingSession } from "./browsing-session";
import { CustomerSessionProvider } from "./customer-session";
import { CartProvider } from "./cart-provider";
export function StorefrontProviders({ children, portfolio }: {
    children: ReactNode;
    portfolio: boolean;
}) {
    const path = usePathname();
    if (path === "/demo" || path.startsWith("/demo/"))
        return children;
    if (path === "/admin" || path.startsWith("/admin/"))
        return <CustomerSessionProvider>{children}</CustomerSessionProvider>;
    return <>{portfolio && <aside className="portfolio-notice">A CommerceHub portfolio experience. Explore freely — purchases, payments and fulfillment are unavailable.</aside>}<CustomerSessionProvider><CartProvider><BrowsingSession>{children}</BrowsingSession></CartProvider></CustomerSessionProvider></>;
}
