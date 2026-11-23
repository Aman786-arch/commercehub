import "server-only";
import { liveCheckoutEnabled, publicDeployment } from "../deployment-policy";

export function paymentsEnabled(): boolean {
  return publicDeployment(process.env) ? liveCheckoutEnabled(process.env) : process.env.COMMERCEHUB_PAYMENTS_ENABLED === "true";
}

export function paymentInitiationEnabled(): boolean {
  return paymentsEnabled() && process.env.COMMERCEHUB_CHECKOUT_PAUSED !== "true";
}
