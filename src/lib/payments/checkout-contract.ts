/** Public response validation only. Private credentials never enter this module. */
export function readyCheckout<M extends "live" | "test">(value: unknown, mode: M): value is { status: "READY"; mode: M; gatewayOrderId: string; amountMinor: number; currency: "INR"; keyId: string } {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return v.status === "READY" && v.mode === mode && typeof v.gatewayOrderId === "string" && /^order_[A-Za-z0-9]{1,94}$/.test(v.gatewayOrderId) &&
    Number.isSafeInteger(v.amountMinor) && Number(v.amountMinor) >= 100 && Number(v.amountMinor) <= 2_147_483_647 && v.currency === "INR" &&
    typeof v.keyId === "string" && new RegExp(`^rzp_${mode}_[A-Za-z0-9]+$`).test(v.keyId);
}
