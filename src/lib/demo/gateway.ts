import "server-only";
import type { DemoGateway } from "./service";
import type { RazorpayPayment } from "@/lib/payments/razorpay";
import { boundedBody, uuid } from "./security";
import { DEMO_MAX_MINOR } from "./contracts";
/** Purpose-specific Test Mode adapter. Never reads storefront RAZORPAY_* variables. */
export function demoGateway(keyId: string, secret: string, transport: typeof fetch = fetch): DemoGateway {
    if (!/^rzp_test_[A-Za-z0-9]+$/.test(keyId) || !secret)
        throw new Error("Test Mode keys required.");
    async function request(path: string, body?: unknown) {
        const response = await transport("https://api.razorpay.com/v1/" + path, { method: body ? "POST" : "GET", headers: { Authorization: "Basic " + Buffer.from(`${keyId}:${secret}`).toString("base64"), "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000) });
        if (!response.ok)
            throw new Error("Demo provider unavailable.");
        return JSON.parse(Buffer.from(await boundedBody(response, 65536)).toString("utf8"));
    }
    function order(v: Record<string, unknown>) {
        if (!v || typeof v.id !== "string" || !/^order_[A-Za-z0-9]{1,94}$/.test(v.id) || !Number.isSafeInteger(v.amount) || Number(v.amount) < 100 || Number(v.amount) > DEMO_MAX_MINOR || v.currency !== "INR" || !["created", "attempted", "paid"].includes(String(v.status)))
            throw new Error("Invalid provider order.");
        return { id: v.id, amount: Number(v.amount), currency: "INR", status: String(v.status) };
    }
    function payment(v: Record<string, unknown>): RazorpayPayment {
        if (!v || typeof v.id !== "string" || !/^pay_[A-Za-z0-9]{1,96}$/.test(v.id) || typeof v.order_id !== "string" || !/^order_[A-Za-z0-9]{1,94}$/.test(v.order_id) || !Number.isSafeInteger(v.amount) || Number(v.amount) < 100 || Number(v.amount) > DEMO_MAX_MINOR || v.currency !== "INR" || typeof v.status !== "string" || typeof v.captured !== "boolean")
            throw new Error("Invalid provider payment.");
        return { id: v.id, order_id: v.order_id, amount: Number(v.amount), currency: "INR", status: v.status, captured: v.captured };
    }
    return {
        async createOrder(amount, currency, receipt) { if (!uuid(receipt) || !Number.isSafeInteger(amount) || amount < 100 || amount > DEMO_MAX_MINOR || currency !== "INR")
            throw new Error("Invalid demo amount."); const result = order(await request("orders", { amount, currency, receipt })); if (result.amount !== amount || result.status !== "created")
            throw new Error("Provider order mismatch."); return result; },
        async findOrder(receipt) { if (!uuid(receipt))
            throw new Error("Invalid receipt."); const list = await request("orders?receipt=" + encodeURIComponent(receipt) + "&count=2"); if (!Array.isArray(list.items) || list.items.length > 1)
            throw new Error("Ambiguous order."); if (!list.items.length)
            return null; if (list.items[0].receipt !== receipt)
            throw new Error("Receipt mismatch."); return order(list.items[0]); },
        async payment(id) { if (!/^pay_[A-Za-z0-9]{1,96}$/.test(id))
            throw new Error("Invalid payment."); const result = payment(await request("payments/" + id)); if (result.id !== id)
            throw new Error("Payment mismatch."); return result; },
        async orderPayments(id) { if (!/^order_[A-Za-z0-9]{1,94}$/.test(id))
            throw new Error("Invalid order."); const list = await request("orders/" + id + "/payments"); if (!Array.isArray(list.items) || list.items.length > 100)
            throw new Error("Invalid provider payments."); return list.items.map((v: Record<string, unknown>) => { const p = payment(v); if (p.order_id !== id)
            throw new Error("Order mismatch."); return p; }); },
    };
}
