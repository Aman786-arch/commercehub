
import Link from "next/link";

type Props = {
  orderId: string;
  status: string;
  expiresAt: string;
  isExpired: boolean;
};

export function OrderPaymentLink({
  orderId,
  status,
  isExpired,
}: Props) {
  const enabled =
    process.env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED ===
    "true";

  const payable =
    status === "PENDING_PAYMENT" && !isExpired;

  if (!payable) return null;

  if (!enabled) {
    return (
      <span className="payment-disabled-label">
        Payments unavailable
      </span>
    );
  }

  return (
    <Link
      href={`/orders/${orderId}/pay`}
      className="inline-block rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700"
    >
      Pay securely
    </Link>
  );
}
