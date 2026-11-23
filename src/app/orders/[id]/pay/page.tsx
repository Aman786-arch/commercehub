
import { formatPrice } from "@/lib/catalog";
import Link from "next/link";
import { Suspense } from "react";

import { currentCustomerSession } from "@/lib/auth/session";
import { connection } from "next/server";
import { CustomerArea } from "@/components/customer-area";
import { configuredPaymentMode } from "@/lib/payments/configuration";
import { getPrisma } from "@/lib/prisma";
import { RazorpayCheckout } from "@/components/razorpay-checkout";
import { paymentsEnabled, paymentInitiationEnabled } from "@/lib/payments/feature";



async function OrderPaymentDetails({
  orderId,
}: {
  orderId: string;
}) {
  await connection();
  const session = await currentCustomerSession();
  const customer = session?.user;

  if (!customer) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl bg-white p-8 text-center text-neutral-900">
        <h1 className="text-2xl font-bold">
          Sign in to continue
        </h1>
        <p className="mt-3 text-neutral-600">
          Please sign in to view your order payment.
        </p>
        <Link
          href="/login"
          className="mt-5 inline-block font-semibold text-blue-600"
        >
          Sign in
        </Link>
      </div>
    );
  }

  const order = await getPrisma().order.findFirst({
    where: {
      id: orderId,
      userId: customer.id,
      snapshotSealed: true,
    },
    select: {
      id: true,
      status: true,
      totalMinor: true,
      currency: true,
      expiresAt: true,
      createdAt: true,
      items: {
        select: {
          id: true,
          productName: true,
          variantName: true,
          quantity: true,
          lineTotalMinor: true,
        },
      },
    },
  });

  if (!order) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl bg-white p-8 text-center text-neutral-900">
        <h1 className="text-2xl font-bold">
          Order not found
        </h1>
        <p className="mt-3 text-neutral-600">
          This order is unavailable or does not belong
          to your account.
        </p>
        <Link href="/orders" className="mt-5 inline-block text-blue-600">
          Back to orders
        </Link>
      </div>
    );
  }

  const expired = order.expiresAt <= new Date();

  const eligible =
    order.status === "PENDING_PAYMENT" &&
    !expired && paymentInitiationEnabled() &&
    order.currency === "INR";

  return (
    <CustomerArea ownerId={customer.id} sessionId={session!.sessionId}><div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="rounded-3xl border border-neutral-200 bg-white p-6 text-neutral-900 shadow-sm sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
          CommerceHub
        </p>

        <h1 className="mt-3 text-3xl font-bold">
          Order payment
        </h1>

        <p className="mt-2 break-all text-sm text-neutral-500">
          Order #{order.id}
        </p>

        <div className="mt-6 space-y-4 border-t border-neutral-200 pt-6">
          {order.items.map((item) => (
            <div
              key={item.id}
              className="flex justify-between gap-4 text-sm"
            >
              <div>
                <p className="font-semibold">
                  {item.productName}
                </p>
                <p className="text-neutral-500">
                  {item.variantName} · Qty {item.quantity}
                </p>
              </div>

              <span className="font-medium">
                {formatPrice(item.lineTotalMinor, order.currency)}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-6 flex items-center justify-between border-t border-neutral-200 pt-5">
          <span className="text-lg font-semibold">
            Order total
          </span>
          <span className="text-2xl font-bold">
            {formatPrice(order.totalMinor, order.currency)}
          </span>
        </div>

        <div className="mt-6 rounded-xl bg-neutral-100 p-4 text-sm">
          <span className="font-semibold">
            Order status:
          </span>{" "}
          {order.status.replaceAll("_", " ")}

          {expired && order.status === "PENDING_PAYMENT" && (
            <p className="mt-2 text-amber-700">
              The payment window for this order has expired.
            </p>
          )}
        </div>
      </div>

      {!paymentsEnabled() ? (
        <div className="rounded-2xl bg-white p-6 text-center text-neutral-900"><h2 className="text-lg font-semibold">Payments are unavailable</h2><p className="mt-3">This portfolio does not process payments or fulfill purchases. Existing order amounts and statuses remain visible.</p><Link href="/orders" className="mt-5 inline-block text-blue-600">View my orders</Link></div>
      ) : eligible ? (
        <RazorpayCheckout orderId={order.id} mode={configuredPaymentMode()} />
      ) : order.currency === "USD" || order.currency === "INR" ? (
        <RazorpayCheckout orderId={order.id} currency={order.currency} recoveryOnly mode={configuredPaymentMode()} />
      ) : (
        <div className="rounded-2xl bg-white p-6 text-center text-neutral-900">
          <h2 className="text-lg font-semibold">
            {order.status === "PAID" ||
            order.status === "FULFILLED"
              ? "Your order is already paid"
              : "Payment is unavailable for this order"}
          </h2>

          <p className="mt-3 text-sm text-neutral-500">
            You can check your latest order status
            from your account.
          </p>

          <Link
            href="/orders"
            className="mt-5 inline-block font-semibold text-blue-600"
          >
            View my orders
          </Link>
        </div>
      )}
    </div></CustomerArea>
  );
}

export default async function PayOrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!uuid.test(id)) {
    return (
      <main className="payment-page min-h-screen bg-neutral-100 px-4 py-16 text-center text-neutral-900">
        Invalid order reference.
      </main>
    );
  }

  return (
    <main className="payment-page min-h-screen bg-neutral-100 px-4 py-12 sm:py-20">
      <Suspense
        fallback={
          <p className="text-center text-neutral-600">
            Loading order details...
          </p>
        }
      >
        <OrderPaymentDetails orderId={id} />
      </Suspense>
    </main>
  );
}
