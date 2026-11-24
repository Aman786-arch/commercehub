
"use client";

import Script from "next/script";
import { useRef, useState } from "react";
import { readyCheckout } from "@/lib/payments/checkout-contract";

type CheckoutResponse = {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
};

type RazorpayInstance = {
  open: () => void;
  on: (
    event: string,
    callback: (error: unknown) => void
  ) => void;
};

type RazorpayConstructor = new (
  options: Record<string, unknown>
) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

type PaymentState =
  | "idle"
  | "starting"
  | "checkout"
  | "verifying"
  | "paid"
  | "pending"
  | "error";

type InitiateResponse = {
  mode?: "test" | "live";
  status: "READY" | "PENDING_RECONCILIATION";
  gatewayOrderId?: string;
  amountMinor?: number;
  currency?: string;
  keyId?: string;
};

async function postJson(
  url: string,
  body: Record<string, string>
): Promise<{ ok: boolean; data: unknown }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    body: JSON.stringify(body),
  });

  const data: unknown = await response.json();

  return { ok: response.ok, data };
}

export function RazorpayCheckout({
  orderId,
  currency = "INR",
  recoveryOnly = false,
  mode = "test",
  controlledOwnerTest = false,
}: {
  orderId: string;
  currency?: "INR" | "USD";
  recoveryOnly?: boolean;
  mode?: "test" | "live";
  controlledOwnerTest?: boolean;
}) {
  const [state, setState] = useState<PaymentState>(recoveryOnly ? "pending" : "idle");
  const [message, setMessage] = useState("");
  const [scriptReady, setScriptReady] = useState(false);
  const busy = useRef(false);

  // A second explicit switch for the customer UI.
  // The server's own flag remains authoritative.
  const enabled = controlledOwnerTest ||
    process.env.NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED ===
    "true";

  async function startPayment() {
    if (!enabled || recoveryOnly || currency !== "INR" || busy.current || !scriptReady) return;

    busy.current = true;
    setState("starting");
    setMessage("Preparing secure checkout...");

    try {
      const response = await postJson(
        controlledOwnerTest ? "/api/owner-live-test/initiate" : "/api/payments/initiate",
        { orderId }
      );

      if (!response.ok) {
        throw new Error("Unable to start payment.");
      }

      const data = response.data as InitiateResponse;

      if (data.status === "PENDING_RECONCILIATION") {
        setState("pending");
        setMessage(
          "This payment needs review. Please don't create " +
          "another order or pay again."
        );
        return;
      }

      if (
        !readyCheckout(data, mode) ||
        !window.Razorpay
      ) {
        throw new Error("Invalid checkout configuration.");
      }

      const checkout = new window.Razorpay({
        key: data.keyId,
        amount: data.amountMinor,
        currency: "INR",
        name: "CommerceHub",
        description: "Secure order payment",
        order_id: data.gatewayOrderId,
        theme: { color: "#2563eb" },
        retry: { enabled: false },

        handler: async (payment: CheckoutResponse) => {
          busy.current = true;
          setState("verifying");
          setMessage("Checking payment with the bank...");

          try {
            if (
              payment.razorpay_order_id !==
              data.gatewayOrderId
            ) {
              throw new Error("Order reference mismatch.");
            }

            const result = await postJson(
              controlledOwnerTest ? "/api/owner-live-test/verify" : "/api/payments/verify",
              {
                commerceOrderId: orderId,
                gatewayPaymentId:
                  payment.razorpay_payment_id,
                signature: payment.razorpay_signature,
              }
            );

            if (!result.ok) {
              throw new Error(
                "Payment confirmation is still pending."
              );
            }

            const verified = result.data as {
              status?: string;
            };

            if (
              verified.status === "PAID" ||
              verified.status === "ALREADY_SETTLED"
            ) {
              setState("paid");
              setMessage(
                "Payment confirmed! Your order is paid."
              );
            } else {
              setState("pending");
              setMessage(
                "Payment needs reconciliation. Please " +
                "don't pay again. Check your order status."
              );
            }
          } catch {
            setState("pending");
            setMessage(
              "We could not confirm the payment yet. " +
              "Please check your order status before " +
              "attempting another payment."
            );
          } finally {
            busy.current = false;
          }
        },

        modal: {
          ondismiss: () => {
            setState((current) => {
              if (
                current === "verifying" ||
                current === "paid" ||
                current === "pending"
              ) {
                return current;
              }

              setMessage(
                "Checkout closed. Check your order " +
                "before trying again."
              );
              return "idle";
            });
            busy.current = false;
          },
        },
      });

      checkout.on("payment.failed", () => {
        setState("pending");
        setMessage(
          "Payment wasn't confirmed. Check your " +
          "order status before retrying."
        );
        busy.current = false;
      });

      setState("checkout");
      setMessage("Complete your payment in Razorpay.");
      checkout.open();
    } catch {
      setState("error");
      setMessage(
        "Unable to open checkout. Please try again later."
      );
    } finally {
      busy.current = false;
    }
  }

  const isBusy =
    state === "starting" ||
    state === "checkout" ||
    state === "verifying";

  return (
    <section className="payment-checkout mx-auto w-full max-w-lg rounded-3xl border border-neutral-200 bg-white p-6 text-neutral-900 shadow-xl sm:p-10">
      {enabled && !recoveryOnly && currency === "INR" && <Script
        src="https://checkout.razorpay.com/v1/checkout.js"
        strategy="afterInteractive"
        onLoad={() => setScriptReady(true)}
        onError={() => setScriptReady(false)}
      />}

      <div className="mb-6 flex items-center justify-between gap-3">
        <span className="text-sm font-semibold uppercase tracking-widest text-blue-600">
          CommerceHub
        </span>
        <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-medium">
          Secure checkout
        </span>
      </div>

      <h1 className="text-3xl font-bold tracking-tight">
        Complete your order
      </h1>

      <p className="mt-3 text-sm leading-6 text-neutral-500">
        Pay securely using Razorpay. Your order will
        be confirmed only after server-side verification.
      </p>

      <div className="mt-7 rounded-2xl bg-neutral-50 p-4">
        <p className="text-xs uppercase tracking-wide text-neutral-500">
          Order reference
        </p>
        <p className="mt-2 break-all font-mono text-sm">
          {orderId}
        </p>
        <p className="mt-3 text-sm font-medium">
          Currency: {currency}{currency === "USD" ? " (historical order; recovery only)" : ""}
        </p>
      </div>

      <button
        type="button"
        onClick={startPayment}
        disabled={
          !enabled ||
          !scriptReady ||
          isBusy ||
          state === "paid" ||
          state === "pending"
        }
        className="mt-7 w-full rounded-xl bg-blue-600 px-5 py-4 font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {!enabled
          ? "Payments coming soon"
          : state === "starting"
            ? "Preparing checkout..."
            : state === "verifying"
              ? "Verifying payment..."
              : state === "paid"
                ? "Payment confirmed"
                : state === "pending"
                  ? "Payment status pending"
                  : isBusy
                    ? "Checkout is open"
                    : !scriptReady
                      ? "Loading secure checkout..."
                      : "Pay securely"}
      </button>

      {message && (
        <p
          role="status"
          aria-live="polite"
          className="mt-5 rounded-xl bg-neutral-100 p-4 text-sm leading-6"
        >
          {message}
        </p>
      )}

      {enabled && state === "pending" && (
        <button type="button" className="mt-4 underline" onClick={async () => {
          if (busy.current) return;
          busy.current = true;
          try {
            const result = await postJson(controlledOwnerTest ? "/api/owner-live-test/recover" : "/api/payments/recover", { orderId });
            const status = (result.data as { status?: string })?.status;
            if (result.ok && ["PAID", "ALREADY_SETTLED"].includes(status ?? "")) {
              setState("paid"); setMessage("Payment confirmed! Your order is paid.");
            } else setMessage("Payment is awaiting confirmation or review. Do not pay again.");
          } catch { setMessage("Unable to check payment status. Please try again later; do not pay again."); }
          finally { busy.current = false; }
        }}>Check payment status</button>
      )}

      {!enabled && (
        <p className="mt-4 text-center text-sm text-amber-700">
          Payment processing is disabled while
          integration testing is in progress.
        </p>
      )}

      <p className="mt-6 text-center text-xs text-neutral-500">
        Do not retry if your bank has charged you
        and your order is still pending.
      </p>
    </section>
  );
}
