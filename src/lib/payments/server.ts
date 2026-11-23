import { COMMERCE_CURRENCY } from "@/lib/commerce-currency";
import "server-only";
import { authEnvironment } from "@/lib/auth/policy";
import { currentCustomer } from "@/lib/auth/session";
import { consumeAuthLimit } from "@/lib/auth/server";
import { getPrisma } from "@/lib/prisma";
import { paymentsEnabled, paymentInitiationEnabled } from "./feature";
import { handlePaymentRequest } from "./http";
import { prismaPaymentStore } from "./prisma-store";
import { createRazorpayOrder, findRazorpayOrder } from "./razorpay";
import { initiatePayment } from "./service";
import { verifyAndSettleCheckout } from "./checkout-verification";
import { checkoutVerificationDependencies, recoverOwnedPayment } from "./checkout-dependencies";
import { paymentCredentials } from "./configuration";

export function paymentHandler(request: Request, action: "initiate" | "verify" | "recover") {
  return handlePaymentRequest(request, action, {
    enabled: action === "initiate" ? paymentInitiationEnabled : paymentsEnabled, config: () => authEnvironment(process.env),
    customer: currentCustomer, consume: consumeAuthLimit,
    verify: input => verifyAndSettleCheckout(input, checkoutVerificationDependencies()),
    recover: recoverOwnedPayment,
    initiate: async (userId, orderId) => {
      // Fail before reserving an attempt when the explicitly selected profile is unavailable.
      const { keyId, mode } = paymentCredentials();
      const result = await initiatePayment(prismaPaymentStore, { createOrder: createRazorpayOrder, findOrder: findRazorpayOrder }, userId, orderId);
      if (result.status !== "READY") return result;
      // Recheck eligibility after the remote call; cancellation/expiry can race.
      const order = await getPrisma().order.findFirst({ where: { id: orderId, userId, snapshotSealed: true, status: "PENDING_PAYMENT", currency: COMMERCE_CURRENCY, expiresAt: { gt: new Date() } }, select: { totalMinor: true } });
      if (!order) throw new Error("PAYMENT_ORDER_UNAVAILABLE");
      return { ...result, amountMinor: order.totalMinor, currency: COMMERCE_CURRENCY, keyId, mode };
    },
  });
}
