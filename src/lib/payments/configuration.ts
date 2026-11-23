import "server-only";
import { liveCheckoutEnabled, publicDeployment } from "../deployment-policy";

export function configuredPaymentMode(env = process.env): "live" | "test" {
  return env.COMMERCEHUB_CHECKOUT_MODE === "razorpay-live-v1" ? "live" : "test";
}
/** Private credentials stay server-side. No fallback to DEMO_* or other profiles. */
export function paymentCredentials(env = process.env) {
  const mode = configuredPaymentMode(env);
  if (publicDeployment(env) && !liveCheckoutEnabled(env)) throw new Error("PAYMENT_CONFIGURATION_UNAVAILABLE");
  if (!publicDeployment(env) && mode !== "test") throw new Error("PAYMENT_CONFIGURATION_UNAVAILABLE");
  const keyId = env.RAZORPAY_KEY_ID, keySecret = env.RAZORPAY_KEY_SECRET;
  if (!new RegExp(`^rzp_${mode}_[A-Za-z0-9]+$`).test(keyId ?? "") || !keySecret) throw new Error("PAYMENT_CONFIGURATION_UNAVAILABLE");
  return { mode, keyId: keyId!, keySecret };
}
