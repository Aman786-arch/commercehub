import "server-only";
import { assertStagedLiveEnvironment } from "../deployment-policy";
import { ownerTestApproval, approvalOpen } from "./owner-test-policy";

export function controlledTestConfig(env = process.env) {
  try {
    assertStagedLiveEnvironment(env);
    const approval = ownerTestApproval(env.COMMERCEHUB_OWNER_LIVE_TEST_APPROVAL);
    if (!approval || !env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.RAZORPAY_WEBHOOK_SECRET) return null;
    return { approval, credentials: { mode: "live" as const, keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET }, webhookSecret: env.RAZORPAY_WEBHOOK_SECRET };
  } catch { return null; }
}
export function controlledTestPurchasing(env = process.env) {
  const config = controlledTestConfig(env);
  return config && env.COMMERCEHUB_OWNER_LIVE_TEST_ENABLED === "true" && approvalOpen(config.approval) ? config : null;
}
