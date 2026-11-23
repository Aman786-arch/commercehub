import type { CartDTO } from "@/types/cart";
import type { CheckoutQuote, OrderDTO, OrderHistory } from "@/types/order";
export const DEMO_NOTICE = "Demo Payment — No Real Money Charged.";
export const DEMO_COOKIE = "commercehub.demo.session";
export const DEMO_MAX_MINOR = 50000;
export const DEMO_SESSION_SECONDS = 86400;
export const DEMO_PRODUCTS = [
    { code: "lamp", name: "The evening light", detail: "A quiet glow, beautifully considered.", image: "/images/lamp.jpg", priceMinor: 12901 },
    { code: "bag", name: "The everyday carry", detail: "Made for the rhythm of your day.", image: "/images/bag.jpg", priceMinor: 8900 },
    { code: "speaker", name: "The listening room", detail: "A little atmosphere. A lot of character.", image: "/images/speaker.jpg", priceMinor: 15900 },
] as const;
export type DemoProduct = {
    code: string;
    name: string;
    detail: string;
    image: string;
    priceMinor: number;
    variantId: string;
    stock: number;
};
export type DemoSession = {
    id: string;
    csrfToken: string;
    expiresAt: string;
};
export type DemoState = {
    session: DemoSession | null;
    products: DemoProduct[];
};
export type DemoPayment = {
    status: "READY";
    keyId: string;
    gatewayOrderId: string;
    amountMinor: number;
    currency: "INR";
} | {
    status: "PENDING_RECONCILIATION";
};
export type { CartDTO, CheckoutQuote, OrderDTO, OrderHistory };
export function allowedDemoRoute(path: string, method: string): boolean {
    const fixed: Record<string, string[]> = { "/catalog": ["GET"], "/session": ["GET", "POST", "DELETE"], "/cart": ["GET", "POST"], "/checkout": ["GET", "POST"], "/orders": ["GET"], "/payments/initiate": ["POST"], "/payments/verify": ["POST"], "/payments/recover": ["POST"] };
    return fixed[path]?.includes(method) ?? (/^\/orders\/[0-9a-f-]{36}$/i.test(path) && ["GET", "POST"].includes(method));
}
