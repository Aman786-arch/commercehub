import { authEnvironment } from "../auth/policy";
import { consumeAuthLimit } from "../auth/server";
import { checkoutInput, OrderError } from "../orders/policy";
import { isUuid } from "../cart/policy";
import { readPaymentJson, validatePaymentOrigin, PaymentRequestError } from "./request-security";
import { OwnerTestError, ownerTestCustomer, ownerTestReadiness, ownerTestCheckout, createOwnerTestOrder, initiateOwnerTest, verifyOwnerTest, recoverOwnerTest } from "./owner-test-server";

function json(value: unknown, status = 200) { return Response.json(value, { status, headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie, Origin", "X-Content-Type-Options": "nosniff" } }); }
export type OwnerTestActions = { customer: typeof ownerTestCustomer; readiness: typeof ownerTestReadiness; checkout: typeof ownerTestCheckout; create: typeof createOwnerTestOrder; initiate: typeof initiateOwnerTest; verify: typeof verifyOwnerTest; recover: typeof recoverOwnerTest; consume: typeof consumeAuthLimit; origin: () => string };
const defaults: OwnerTestActions = { customer: ownerTestCustomer, readiness: ownerTestReadiness, checkout: ownerTestCheckout, create: createOwnerTestOrder, initiate: initiateOwnerTest, verify: verifyOwnerTest, recover: recoverOwnerTest, consume: consumeAuthLimit, origin: () => authEnvironment(process.env).origin };
export async function ownerTestHandler(request: Request, action: string, deps = defaults) {
  try {
    const origin = deps.origin(), url = new URL(request.url);
    if (url.search || url.origin !== origin || ["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "") || request.headers.has("origin") && request.headers.get("origin") !== origin) return json({ error: "Request rejected." }, 403);
    if (!(["readiness", "checkout"].includes(action) && request.method === "GET" || ["create", "initiate", "verify", "recover"].includes(action) && request.method === "POST")) return json({ error: "Not found." }, 404);
    if (request.method === "POST") validatePaymentOrigin(request, origin);
    const user = await deps.customer(request.headers); // Verified OWNER before all data, throttles or provider work.
    if (action === "readiness") return json(await deps.readiness(user.id));
    if (action === "checkout") return json({ ...await deps.checkout(user.id), contactEmail: user.email });
    const limit = await deps.consume("owner-live-test:" + user.id, { window: 60, max: 10 });
    if (!limit.allowed) return json({ error: "Please wait before retrying." }, 429);
    const body = await readPaymentJson(request);
    if (action === "create") return json({ order: await deps.create(user.id, checkoutInput(body)) });
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new OwnerTestError("Invalid controlled request.", 400);
    const b = body as Record<string, unknown>, allowed = action === "verify" ? ["commerceOrderId", "gatewayPaymentId", "signature"] : ["orderId"];
    if (Object.keys(b).some(k => !allowed.includes(k))) throw new OwnerTestError("Unexpected controlled payment fields.", 400);
    const id = action === "verify" ? b.commerceOrderId : b.orderId;
    if (!isUuid(id)) throw new OwnerTestError("Invalid order.", 400);
    if (action === "initiate") return json(await deps.initiate(user.id, id));
    if (action === "recover") return json({ status: await deps.recover(user.id, id) });
    if (typeof b.gatewayPaymentId !== "string" || !/^pay_[A-Za-z0-9]{1,96}$/.test(b.gatewayPaymentId) || typeof b.signature !== "string" || !/^[a-fA-F0-9]{64}$/.test(b.signature)) throw new OwnerTestError("Invalid capture verification.", 400);
    return json({ status: await deps.verify({ userId: user.id, commerceOrderId: id, gatewayPaymentId: b.gatewayPaymentId, signature: b.signature }) });
  } catch (e) {
    if (e instanceof OwnerTestError || e instanceof PaymentRequestError || e instanceof OrderError) return json({ error: e.message }, e.status);
    if (e instanceof Error && e.message === "INVALID_PAYMENT_SIGNATURE") return json({ error: "Invalid payment signature." }, 401);
    return json({ error: "Controlled test unavailable. Check existing order status before retrying; do not pay again." }, 503);
  }
}
