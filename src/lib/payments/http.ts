import type { Consume } from "@/lib/auth/factory";
import type { AuthEnvironment, PublicCustomer } from "@/lib/auth/policy";
import { isUuid } from "@/lib/cart/policy";
import { PaymentRequestError, readPaymentJson, validatePaymentOrigin } from "./request-security";

export type PaymentHttpDependencies = {
  enabled: () => boolean;
  config: () => AuthEnvironment;
  customer: (headers: Headers) => Promise<PublicCustomer | null>;
  consume: Consume;
  initiate: (userId: string, orderId: string) => Promise<unknown>;
  verify: (input: { userId: string; commerceOrderId: string; gatewayPaymentId: string; signature: string }) => Promise<unknown>;
  recover: (userId: string, orderId: string) => Promise<unknown>;
};
function json(body: unknown, status = 200, headers?: HeadersInit) {
  const response = Response.json(body, { status, headers });
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Vary", "Cookie, Origin");
  response.headers.set("X-Content-Type-Options", "nosniff");
  return response;
}
export async function handlePaymentRequest(request: Request, action: "initiate" | "verify" | "recover", deps: PaymentHttpDependencies) {
  try {
    if (!deps.enabled()) return json({ error: "Payments unavailable." }, 503);
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const config = deps.config();
    validatePaymentOrigin(request, config.origin);
    const customer = await deps.customer(request.headers);
    if (!customer || !isUuid(customer.id)) return json({ error: "Authentication required." }, 401);
    const network = await deps.consume(`payments:network:${config.trustedIpHeader ? request.headers.get(config.trustedIpHeader) ?? "shared" : "shared"}`, { window: 60, max: 120 });
    const owner = await deps.consume(`payments:${action}:${customer.id}`, { window: 60, max: 20 });
    if (!network.allowed || !owner.allowed) return json({ error: "Too many payment requests." }, 429, { "Retry-After": String(network.retryAfter ?? owner.retryAfter ?? 60) });
    const body = await readPaymentJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new PaymentRequestError("Invalid payment request.", 400);
    const data = body as Record<string, unknown>;
    const keys = action === "verify" ? ["commerceOrderId", "gatewayPaymentId", "signature"] : ["orderId"];
    if (Object.keys(data).some(key => !keys.includes(key))) throw new PaymentRequestError("Invalid payment request.", 400);
    const orderId = data[action === "verify" ? "commerceOrderId" : "orderId"];
    if (typeof orderId !== "string" || !isUuid(orderId)) throw new PaymentRequestError("Invalid order.", 400);
    if (action === "initiate") {
      const result = await deps.initiate(customer.id, orderId);
      const pending = result && typeof result === "object" && "status" in result && result.status === "PENDING_RECONCILIATION";
      return json(result, pending ? 202 : 200);
    }
    if (action === "recover") return json({ status: await deps.recover(customer.id, orderId) });
    if (typeof data.gatewayPaymentId !== "string" || !/^pay_[A-Za-z0-9]{1,96}$/.test(data.gatewayPaymentId) ||
        typeof data.signature !== "string" || !/^[a-fA-F0-9]{64}$/.test(data.signature)) throw new PaymentRequestError("Invalid payment verification request.", 400);
    return json({ status: await deps.verify({ userId: customer.id, commerceOrderId: orderId, gatewayPaymentId: data.gatewayPaymentId, signature: data.signature }) });
  } catch (error) {
    if (error instanceof PaymentRequestError) return json({ error: error.message }, error.status);
    const message = error instanceof Error ? error.message : "";
    if (message === "INVALID_PAYMENT_SIGNATURE") return json({ error: "Invalid payment signature." }, 401);
    if (message === "PAYMENT_NOT_FOUND") return json({ error: "Payment not found." }, 404);
    if (["PAYMENT_ORDER_UNAVAILABLE", "PAYMENT_RECOVERY_UNAVAILABLE"].includes(message)) return json({ error: "Payment is not available for this order." }, 409);
    return json({ error: "Payment processing unavailable. Check order status before retrying." }, 503, { "Retry-After": "5" });
  }
}
