import { useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Lock,
  ShieldCheck,
  Smartphone,
  Wallet,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { Button } from "../components/common/Button";
import { DishThumbnail } from "../components/common/DishThumbnail";
import { EmptyState } from "../components/common/EmptyState";
import { Modal } from "../components/common/Modal";
import { useCart } from "../contexts/CartContext";
import { useToast } from "../contexts/ToastContext";
import { ApiError, apiRequest } from "../lib/apiClient";
import { formatPaiseToINR } from "../lib/format";
import type {
  CreatePaymentOrderResponse,
  PreviewOrderResponse,
  VerifyPaymentResponse,
} from "../types/api";

export interface PaymentRouteState {
  preview: PreviewOrderResponse;
  confirmHighValue: boolean;
  deliveryAddress?: string | null;
}

type PaymentMethodTab = "upi" | "card";

interface RazorpayHandlerResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckoutInstance {
  open: () => void;
  on: (event: string, cb: (payload: { error?: { description?: string } }) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckoutInstance;
  }
}

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)));
      existing.addEventListener("error", () => resolve(false));
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function PaymentPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { refreshCart } = useCart();
  const { pushToast } = useToast();

  const routeState = (location.state as PaymentRouteState | null) ?? null;
  const preview = routeState?.preview ?? null;
  const confirmHighValue = Boolean(routeState?.confirmHighValue);
  const deliveryAddress = routeState?.deliveryAddress ?? preview?.delivery_address ?? null;

  const [selectedMethod, setSelectedMethod] = useState<PaymentMethodTab>("upi");
  const [phase, setPhase] = useState<
    "idle" | "creating" | "checkout" | "verifying" | "failed" | "cancelled" | "unconfigured"
  >("idle");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [lastPaymentId, setLastPaymentId] = useState<string | null>(null);
  const [demoOrder, setDemoOrder] = useState<CreatePaymentOrderResponse | null>(null);
  const [demoUpiId, setDemoUpiId] = useState("success@razorpay");

  if (!preview) {
    return (
      <div className="mx-auto max-w-2xl">
        <EmptyState
          icon={<CreditCard className="h-6 w-6" />}
          title="No active order preview"
          description="Review your cart and confirm your order details before proceeding to secure payment."
          action={
            <Link to="/cart">
              <Button>Go to Cart</Button>
            </Link>
          }
        />
      </div>
    );
  }

  const recordOutcome = async (paymentId: string, status: "failed" | "cancelled", reason?: string) => {
    try {
      await apiRequest(`/api/payments/${encodeURIComponent(paymentId)}/status`, {
        method: "POST",
        body: { status, reason: reason || null },
      });
    } catch {
      // Non-fatal telemetry update
    }
  };

  const handlePayNow = async () => {
    if (phase === "creating" || phase === "verifying") return;
    setPhase("creating");
    setStatusMessage(null);

    let created: CreatePaymentOrderResponse;
    try {
      created = await apiRequest<CreatePaymentOrderResponse>("/api/payments/create-order", {
        method: "POST",
        body: {
          confirmation_id: preview.confirmation_id,
          confirm_high_value: confirmHighValue,
          delivery_address: deliveryAddress || null,
        },
      });
      setLastPaymentId(created.payment_id);
    } catch (err) {
      if (err instanceof ApiError && err.code === "PAYMENT_NOT_CONFIGURED") {
        setPhase("unconfigured");
        setStatusMessage(err.message);
        return;
      }
      setPhase("failed");
      setStatusMessage(err instanceof ApiError ? err.message : "Could not initialize payment.");
      return;
    }

    if (created.razorpay_key_id === "rzp_demo_local") {
      setDemoOrder(created);
      setPhase("checkout");
      return;
    }

    const sdkReady = await loadRazorpayScript();
    if (!sdkReady || !window.Razorpay) {
      setPhase("failed");
      setStatusMessage(
        "Could not load Razorpay Checkout. Please check your connection and try again."
      );
      return;
    }

    setPhase("checkout");

    const options: Record<string, unknown> = {
      key: created.razorpay_key_id,
      amount: created.amount_paise,
      currency: created.currency,
      name: "Twiggy",
      description: `Order from ${preview.restaurant.name}`,
      order_id: created.razorpay_order_id,
      prefill: {
        name: created.prefill.name,
        email: created.prefill.email,
      },
      theme: {
        color: "#F97316",
      },
      method: {
        upi: true,
        card: true,
        netbanking: false,
        wallet: false,
      },
      modal: {
        ondismiss: () => {
          void recordOutcome(created.payment_id, "cancelled", "User closed Razorpay checkout");
          setPhase("cancelled");
          setStatusMessage("Payment cancelled. Your cart is untouched and no order was placed.");
        },
      },
      handler: async (resp: RazorpayHandlerResponse) => {
        setPhase("verifying");
        setStatusMessage("Verifying payment securely with server...");
        try {
          const verified = await apiRequest<VerifyPaymentResponse>("/api/payments/verify", {
            method: "POST",
            body: {
              payment_id: created.payment_id,
              razorpay_order_id: resp.razorpay_order_id,
              razorpay_payment_id: resp.razorpay_payment_id,
              razorpay_signature: resp.razorpay_signature,
            },
          });
          await refreshCart();
          pushToast("success", `Payment verified! Order ${verified.order.order_number} placed.`);
          navigate(`/orders/${encodeURIComponent(verified.order.order_id)}/track`, {
            replace: true,
          });
        } catch (err) {
          setPhase("failed");
          setStatusMessage(
            err instanceof ApiError
              ? err.message
              : "Payment verification failed. No order was placed."
          );
        }
      },
    };

    const rzp = new window.Razorpay(options);
    rzp.on("payment.failed", (evt) => {
      const desc = evt?.error?.description || "Payment failed at gateway.";
      void recordOutcome(created.payment_id, "failed", desc);
      setPhase("failed");
      setStatusMessage(`${desc} Your cart is untouched and you can retry.`);
    });
    rzp.open();
  };

  const handleDemoComplete = async () => {
    if (!demoOrder || phase === "verifying") return;
    setPhase("verifying");
    setStatusMessage("Verifying payment securely with server...");
    try {
      const verified = await apiRequest<VerifyPaymentResponse>("/api/payments/demo-complete", {
        method: "POST",
        body: {
          payment_id: demoOrder.payment_id,
          method: selectedMethod,
        },
      });
      setDemoOrder(null);
      await refreshCart();
      pushToast("success", `Payment verified! Order ${verified.order.order_number} placed.`);
      navigate(`/orders/${encodeURIComponent(verified.order.order_id)}/track`, {
        replace: true,
      });
    } catch (err) {
      setDemoOrder(null);
      setPhase("failed");
      setStatusMessage(
        err instanceof ApiError
          ? err.message
          : "Payment verification failed. No order was placed."
      );
    }
  };

  const handleDemoCancel = () => {
    if (demoOrder) {
      void recordOutcome(demoOrder.payment_id, "cancelled", "User cancelled checkout");
    }
    setDemoOrder(null);
    setPhase("cancelled");
    setStatusMessage("Payment cancelled. Your cart is untouched and no order was placed.");
  };

  const isBusy = phase === "creating" || phase === "verifying";

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/cart"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-600 hover:text-brand-600"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Cart
        </Link>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-magic-border bg-magic-soft px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-ink">
          <Lock className="h-3.5 w-3.5 text-brand-500" />
          Razorpay Test Mode
        </span>
      </div>

      {/* Heading */}
      <div>
        <h1 className="text-2xl font-extrabold text-ink sm:text-3xl">Secure Payment</h1>
        <p className="mt-1 text-sm text-ink-600">
          Your order is confirmed only after your payment is verified and captured server-side.
        </p>
      </div>

      {/* Status alerts */}
      {phase === "unconfigured" || phase === "failed" || phase === "cancelled" ? (
        <div
          role="alert"
          className={`flex items-start gap-3 rounded-2xl border p-4 text-sm ${
            phase === "cancelled"
              ? "border-magic-border bg-magic-soft text-ink"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          <AlertTriangle
            className={`mt-0.5 h-5 w-5 shrink-0 ${
              phase === "cancelled" ? "text-magic-dark" : "text-rose-600"
            }`}
          />
          <div className="space-y-1">
            <p className="font-bold">
              {phase === "cancelled"
                ? "Payment Cancelled"
                : phase === "unconfigured"
                  ? "Payment Gateway Not Configured"
                  : "Payment Failed"}
            </p>
            <p className="text-xs leading-relaxed">{statusMessage}</p>
            {lastPaymentId ? (
              <p className="text-[11px] opacity-75">Reference: {lastPaymentId}</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {phase === "verifying" ? (
        <div className="flex items-center gap-3 rounded-2xl border border-brand-200 bg-brand-50 p-4 text-sm font-semibold text-brand-700">
          <CheckCircle2 className="h-5 w-5 animate-pulse text-brand-500" />
          <span>{statusMessage || "Verifying payment securely..."}</span>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Available Payment Methods */}
        <div className="space-y-4 lg:col-span-7">
          <div className="rounded-3xl border border-ink-200/80 bg-white p-5 shadow-sm shadow-ink/5 sm:p-6">
            <h2 className="text-base font-extrabold text-ink">Choose Payment Method</h2>
            <p className="mt-1 text-xs text-ink-500">
              Completed securely inside Razorpay Standard Checkout. Card numbers, CVV, and UPI
              PINs are never stored by Twiggy.
            </p>

            <div className="mt-4 space-y-3">
              {/* UPI Option */}
              <button
                type="button"
                onClick={() => setSelectedMethod("upi")}
                className={`flex w-full items-start gap-3.5 rounded-2xl border p-4 text-left transition ${
                  selectedMethod === "upi"
                    ? "border-brand-500 bg-brand-50/60 ring-2 ring-brand-500/20"
                    : "border-ink-200 bg-white hover:border-brand-300"
                }`}
              >
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                    selectedMethod === "upi"
                      ? "bg-brand-500 text-white"
                      : "bg-cream-200 text-ink"
                  }`}
                >
                  <Smartphone className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-ink">UPI</span>
                    <span className="rounded-full bg-magic-soft px-2 py-0.5 text-[10px] font-bold text-ink">
                      Recommended
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-ink-600">
                    Google Pay, PhonePe &amp; supported UPI apps via Razorpay checkout.
                  </p>
                </div>
              </button>

              {/* Cards Option */}
              <button
                type="button"
                onClick={() => setSelectedMethod("card")}
                className={`flex w-full items-start gap-3.5 rounded-2xl border p-4 text-left transition ${
                  selectedMethod === "card"
                    ? "border-brand-500 bg-brand-50/60 ring-2 ring-brand-500/20"
                    : "border-ink-200 bg-white hover:border-brand-300"
                }`}
              >
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                    selectedMethod === "card"
                      ? "bg-brand-500 text-white"
                      : "bg-cream-200 text-ink"
                  }`}
                >
                  <CreditCard className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="text-sm font-bold text-ink">Credit &amp; Debit Cards</span>
                  <p className="mt-0.5 text-xs text-ink-600">
                    Visa, Mastercard, RuPay &amp; major Indian credit/debit cards.
                  </p>
                </div>
              </button>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2 rounded-2xl border border-ink-100 bg-cream px-4 py-3 text-xs text-ink-600">
              <Wallet className="h-4 w-4 text-brand-500" />
              <span>
                Final payable amount is locked server-side at{" "}
                <strong className="tabular-nums text-ink">
                  {formatPaiseToINR(preview.pricing.grand_total_paise)}
                </strong>
                .
              </span>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-2xl border border-magic-border bg-magic-soft px-4 py-3 text-xs text-ink">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
            <span>
              <strong>Verified checkout:</strong> HMAC-SHA256 signature &amp; captured status are
              verified on the backend before creating your order.
            </span>
          </div>
        </div>

        {/* Right: Order Summary & Pay CTA */}
        <div className="lg:col-span-5">
          <div className="sticky top-20 space-y-4 rounded-3xl border border-ink-200/80 bg-white p-5 shadow-sm shadow-ink/5 sm:p-6">
            <div>
              <h2 className="text-base font-extrabold text-ink">Order Summary</h2>
              <p className="mt-0.5 text-xs font-medium text-ink-500">
                {preview.restaurant.name} • {preview.delivery_city}
                {deliveryAddress ? ` • ${deliveryAddress}` : ""}
              </p>
            </div>

            <ul className="divide-y divide-ink-100 text-sm">
              {preview.items.map((item) => (
                <li key={item.dish_id} className="flex items-center justify-between gap-2.5 py-2.5">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <DishThumbnail dishName={item.name} size="xs" />
                    <span className="truncate text-ink-800">
                      <strong>{item.quantity}×</strong> {item.name}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums font-medium text-ink-700">
                    {formatPaiseToINR(item.line_total_paise)}
                  </span>
                </li>
              ))}
            </ul>

            <div className="space-y-2 rounded-2xl border border-ink-200/70 bg-cream p-4 text-sm tabular-nums">
              <div className="flex justify-between text-ink-600">
                <span>Item Subtotal</span>
                <span>{formatPaiseToINR(preview.pricing.subtotal_paise)}</span>
              </div>
              <div className="flex justify-between text-ink-600">
                <span>Delivery Fee</span>
                <span>{formatPaiseToINR(preview.pricing.delivery_fee_paise)}</span>
              </div>
              <div className="flex justify-between text-ink-600">
                <span>Tax ({preview.pricing.tax_rate_percent}%)</span>
                <span>{formatPaiseToINR(preview.pricing.tax_paise)}</span>
              </div>
              <div className="flex justify-between border-t border-ink-200 pt-2.5 text-base font-extrabold text-ink">
                <span>Final Payable</span>
                <span>{formatPaiseToINR(preview.pricing.grand_total_paise)}</span>
              </div>
            </div>

            {preview.requires_high_value_confirmation ? (
              <div className="rounded-xl border border-magic-border bg-magic-soft px-3 py-2 text-xs font-medium text-ink">
                High-value order (&gt; ₹2,000) — dual confirmation{" "}
                {confirmHighValue ? "completed ✓" : "required"}.
              </div>
            ) : null}

            <Button
              size="lg"
              className="w-full rounded-2xl"
              disabled={isBusy}
              onClick={() => void handlePayNow()}
            >
              <Lock className="h-4 w-4" />
              {phase === "creating"
                ? "Initializing Secure Checkout..."
                : phase === "verifying"
                  ? "Verifying Payment..."
                  : `Secure Pay ${formatPaiseToINR(preview.pricing.grand_total_paise)}`}
            </Button>

            <p className="text-center text-[11px] text-ink-400">
              Secured by Razorpay Standard Checkout (Test Mode)
            </p>
          </div>
        </div>
      </div>

      <Modal
        open={Boolean(demoOrder)}
        onClose={handleDemoCancel}
        title="Complete Secure Payment"
      >
        {demoOrder ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-ink-200 bg-cream p-4">
              <div className="flex items-center justify-between text-sm">
                <span className="font-semibold text-ink-700">{preview.restaurant.name}</span>
                <span className="text-lg font-extrabold text-ink">
                  {formatPaiseToINR(demoOrder.amount_paise)}
                </span>
              </div>
              <p className="mt-1 text-xs text-ink-500">
                Order ID: <span className="font-mono">{demoOrder.razorpay_order_id}</span>
              </p>
            </div>

            {selectedMethod === "upi" ? (
              <div>
                <label
                  htmlFor="demo-upi-id"
                  className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink-600"
                >
                  UPI ID
                </label>
                <input
                  id="demo-upi-id"
                  type="text"
                  value={demoUpiId}
                  onChange={(e) => setDemoUpiId(e.target.value)}
                  className="w-full rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 text-sm text-ink-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
                />
              </div>
            ) : (
              <div className="rounded-xl border border-ink-200 bg-white p-3 text-xs text-ink-700">
                <p className="font-semibold text-ink-900">Test Visa Card •••• 4242</p>
                <p className="mt-0.5 text-ink-500">Exp 12/28 • Instant Test Authorization</p>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <Button variant="secondary" onClick={handleDemoCancel} disabled={phase === "verifying"}>
                Cancel
              </Button>
              <Button onClick={() => void handleDemoComplete()} disabled={phase === "verifying"}>
                <Lock className="h-4 w-4" />
                {phase === "verifying"
                  ? "Verifying..."
                  : `Pay ${formatPaiseToINR(demoOrder.amount_paise)}`}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
