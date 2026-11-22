import "server-only";
import { publicDeployment } from "../deployment-policy";

export function paymentsEnabled(): boolean {
  return !publicDeployment(process.env) && process.env.COMMERCEHUB_PAYMENTS_ENABLED === "true";
}
