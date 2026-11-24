
import "server-only";
import { settlementCurrency, COMMERCE_CURRENCY } from "@/lib/commerce-currency";
import { paymentCredentials } from "./configuration";

export type GatewayCredentials = ReturnType<typeof paymentCredentials>;
function gatewayCredentials(supplied?: GatewayCredentials) {
  if (!supplied) return paymentCredentials();
  if (supplied.mode !== "live" || !/^rzp_live_[A-Za-z0-9]+$/.test(supplied.keyId) || supplied.keySecret.length < 20) throw new RazorpayError("Invalid controlled gateway profile.", 503);
  return supplied;
}
function assertGatewayAvailable(supplied?: GatewayCredentials) {
  try { gatewayCredentials(supplied); } catch { throw new RazorpayError("Payments disabled: configuration unavailable.", 503); }
}

export type RazorpayOrder = {
  id: string;
  amount: number;
  currency: string;
  status: string;
};

export class RazorpayError extends Error {
  constructor(
    message: string,
    public readonly status = 502
  ) {
    super(message);
  }
}

export async function createRazorpayOrder(
  amountMinor: number,
  currency: string,
  receipt: string,
  supplied?: GatewayCredentials
): Promise<RazorpayOrder> {
  assertGatewayAvailable(supplied);
  const { keyId, keySecret } = gatewayCredentials(supplied);

  if (
    !keyId ||
    !keySecret
  ) {
    throw new RazorpayError(
      "Razorpay configuration is unavailable.",
      503
    );
  }

  if (
    !Number.isSafeInteger(amountMinor) ||
    amountMinor < 100 ||
    currency !== COMMERCE_CURRENCY
  ) {
    throw new RazorpayError("Invalid payment amount.", 400);
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(receipt)) throw new RazorpayError("Invalid payment receipt.", 400);

  let response: Response;

  try {
    response = await fetch(
      "https://api.razorpay.com/v1/orders",
      {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(`${keyId}:${keySecret}`).toString("base64"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: amountMinor,
          currency,
          receipt,
        }),
      }
    );
  } catch {
    throw new RazorpayError(
      "Payment provider is temporarily unavailable."
    );
  }

  if (!response.ok) {
    throw new RazorpayError(
      "Payment provider rejected the order."
    );
  }

  const result: unknown = await readGatewayJson(response);

  if (
    !result ||
    typeof result !== "object" ||
    !("id" in result) ||
    typeof result.id !== "string" ||
    !/^order_[A-Za-z0-9]{1,94}$/.test(result.id) ||
    !("amount" in result) ||
    result.amount !== amountMinor ||
    !("currency" in result) ||
    result.currency !== currency ||
    !("status" in result) ||
    result.status !== "created"
  ) {
    throw new RazorpayError(
      "Unexpected payment provider response."
    );
  }

  return result as RazorpayOrder;
}

export type RazorpayPayment = {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
};

export async function fetchRazorpayPayment(
  paymentId: string,
  supplied?: GatewayCredentials
): Promise<RazorpayPayment> {
  assertGatewayAvailable(supplied);
  if (!/^pay_[A-Za-z0-9]{1,96}$/.test(paymentId)) {
    throw new RazorpayError("Invalid payment reference.", 400);
  }

  const { keyId, keySecret } = gatewayCredentials(supplied);

  if (!keyId || !keySecret) {
    throw new RazorpayError("Payment configuration unavailable.", 503);
  }

  let response: Response;

  try {
    response = await fetch(
      `https://api.razorpay.com/v1/payments/${paymentId}`,
      {
        method: "GET",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
        headers: {
          Authorization:
            "Basic " +
            Buffer.from(`${keyId}:${keySecret}`).toString("base64"),
        },
      }
    );
  } catch {
    throw new RazorpayError("Payment verification unavailable.");
  }

  if (!response.ok) {
    throw new RazorpayError("Unable to verify payment.");
  }

  let result: unknown;

  try {
    result = await readGatewayJson(response);
  } catch {
    throw new RazorpayError("Invalid payment provider response.");
  }

  if (
    !result ||
    typeof result !== "object" ||
    !("id" in result) ||
    result.id !== paymentId ||
    !("order_id" in result) ||
    typeof result.order_id !== "string" ||
    !/^order_[A-Za-z0-9]+$/.test(result.order_id) ||
    !("amount" in result) ||
    typeof result.amount !== "number" ||
    !Number.isSafeInteger(result.amount) ||
    !("currency" in result) ||
    typeof result.currency !== "string" ||
    !("status" in result) ||
    typeof result.status !== "string" ||
    !("captured" in result) ||
    typeof result.captured !== "boolean"
  ) {
    throw new RazorpayError("Invalid payment provider response.");
  }

  return result as RazorpayPayment;
}

async function readGatewayJson(response: Response): Promise<unknown> {
  if (!response.body) throw new RazorpayError("Invalid payment provider response.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > 65536) { await reader.cancel(); throw new RazorpayError("Payment provider response too large."); }
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch { throw new RazorpayError("Invalid payment provider response."); }
  finally { reader.releaseLock(); }
}
async function gatewayRead(path: string, supplied?: GatewayCredentials): Promise<unknown> {
  assertGatewayAvailable(supplied);
  const { keyId: id, keySecret: secret } = gatewayCredentials(supplied);
  try {
    const response = await fetch(`https://api.razorpay.com/v1/${path}`, { method: "GET", redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(12000), headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64") } });
    if (!response.ok) throw new Error("gateway rejected");
    return await readGatewayJson(response);
  } catch { throw new RazorpayError("Payment provider recovery unavailable."); }
}
export async function findRazorpayOrder(receipt: string, supplied?: GatewayCredentials): Promise<RazorpayOrder | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(receipt)) throw new RazorpayError("Invalid receipt.", 400);
  const result = await gatewayRead(`orders?receipt=${encodeURIComponent(receipt)}&count=2`, supplied);
  if (!result || typeof result !== "object" || !("items" in result) || !Array.isArray(result.items)) throw new RazorpayError("Invalid order lookup.");
  if (result.items.length === 0) return null; // Absence is NOT permission to recreate.
  if (result.items.length !== 1) throw new RazorpayError("Ambiguous order lookup.");
  const order = result.items[0] as Record<string, unknown>;
  if (!order || order.receipt !== receipt || typeof order.id !== "string" || !/^order_[A-Za-z0-9]{1,94}$/.test(order.id) ||
      !Number.isSafeInteger(order.amount) || Number(order.amount) <= 0 || !settlementCurrency(String(order.currency)) ||
      !["created", "attempted", "paid"].includes(String(order.status))) throw new RazorpayError("Invalid order lookup.");
  return order as unknown as RazorpayOrder;
}
export async function fetchRazorpayOrderPayments(orderId: string, supplied?: GatewayCredentials): Promise<RazorpayPayment[]> {
  if (!/^order_[A-Za-z0-9]{1,94}$/.test(orderId)) throw new RazorpayError("Invalid order reference.", 400);
  const result = await gatewayRead(`orders/${orderId}/payments`, supplied);
  if (!result || typeof result !== "object" || !("items" in result) || !Array.isArray(result.items)) throw new RazorpayError("Invalid payment lookup.");
  return result.items as RazorpayPayment[]; // Each selected payment is re-fetched and fully verified.
}
