// Policy for new commerce. USD is accepted only when verifying an existing
// immutable order/attempt snapshot, never when creating a gateway order.
export const COMMERCE_CURRENCY = "INR" as const;
export type SettlementCurrency = "INR" | "USD";
export function settlementCurrency(value: string): value is SettlementCurrency {
  return value === "INR" || value === "USD";
}
