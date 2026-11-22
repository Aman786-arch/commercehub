
import type {
  SettlementResult,
  VerifiedCapture,
} from "./prisma-settlement";

export type SettlementRecoveryDependencies = {
  persist?: (capture: VerifiedCapture) => Promise<void>;
  settle: (
    capture: VerifiedCapture
  ) => Promise<SettlementResult>;

  reconcile: (
    capture: VerifiedCapture
  ) => Promise<SettlementResult>;
};

export async function settleWithExpiryRecovery(
  capture: VerifiedCapture,
  deps: SettlementRecoveryDependencies
): Promise<SettlementResult> {
  // Failure here must propagate: no acknowledgement without durable evidence.
  if (deps.persist) await retryTemporary(() => deps.persist!(capture));
  try {
    return await retryTemporary(() => deps.settle(capture));
  } catch (error) {
    // Recover only from the known PostgreSQL expiry
    // trigger rejection, not arbitrary database errors.
    const expired =
      error instanceof Error &&
      error.message.includes(
        "Expired order cannot accept payment"
      );

    if (!expired) {
      throw error;
    }

    // The failed settlement transaction rolled back.
    // Record verified capture in a NEW transaction.
    return retryTemporary(() => deps.reconcile(capture));
  }
}

export function temporaryPaymentDatabaseError(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  // Never retry P2028/unknown errors: transaction outcome may be ambiguous.
  return ["P1001", "P1002", "P1008", "P1017", "P2024", "P2034", "40001", "40P01"].includes(String(error.code));
}
async function retryTemporary<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) {
    if (!temporaryPaymentDatabaseError(error)) throw error;
    return work(); // One bounded retry; further failure remains non-2xx/replayable.
  }
}
