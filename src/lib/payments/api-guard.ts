import "server-only";

import { paymentsEnabled } from "./feature";

export class PaymentApiError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

export function requirePaymentsEnabled(): void {
  if (!paymentsEnabled()) {
    throw new PaymentApiError(
      "Payments are temporarily unavailable.",
      503
    );
  }
}