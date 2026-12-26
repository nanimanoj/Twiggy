import { useEffect, useState } from "react";
import { AlertTriangle, Clock, ShieldCheck } from "lucide-react";

import { formatCountdown, formatPaiseToINR } from "../../lib/format";
import type { PreviewOrderResponse } from "../../types/api";
import { PricingBreakdown } from "../cart/PricingBreakdown";
import { Button } from "../common/Button";
import { DishThumbnail } from "../common/DishThumbnail";
import { Modal } from "../common/Modal";

interface ConfirmOrderModalProps {
  preview: PreviewOrderResponse | null;
  open: boolean;
  isSubmitting: boolean;
  onClose: () => void;
  onRefreshPreview: () => Promise<void>;
  onConfirmPlaceOrder: (args: {
    confirmationId: string;
    confirmHighValue: boolean;
    deliveryAddress?: string | null;
  }) => Promise<void>;
}

export function ConfirmOrderModal({
  preview,
  open,
  isSubmitting,
  onClose,
  onRefreshPreview,
  onConfirmPlaceOrder,
}: ConfirmOrderModalProps) {
  // Explicit 2-step state: step 1 = order review, step 2 = separate > ₹2,000 acknowledgement
  const [step, setStep] = useState<1 | 2>(1);
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    setStep(1);
    setHighValueChecked(false);
  }, [preview?.confirmation_id, open]);

  useEffect(() => {
    if (!preview || !open) return;
    const update = () => {
      const diff = Math.floor((new Date(preview.expires_at).getTime() - Date.now()) / 1000);
      setSecondsLeft(Math.max(0, diff));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [preview, open]);

  if (!preview) return null;

  const isExpired = secondsLeft <= 0;
  const requiresHighValue = preview.requires_high_value_confirmation;

  const handleStepOneClick = async () => {
    if (isExpired || isSubmitting) return;
    if (requiresHighValue) {
      setHighValueChecked(false);
      setStep(2);
      return;
    }
    await onConfirmPlaceOrder({
      confirmationId: preview.confirmation_id,
      confirmHighValue: false,
      deliveryAddress: preview.delivery_address,
    });
  };

  const handleHighValueConfirm = async () => {
    if (isExpired || isSubmitting || !highValueChecked) return;
    await onConfirmPlaceOrder({
      confirmationId: preview.confirmation_id,
      confirmHighValue: true,
      deliveryAddress: preview.delivery_address,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={step === 1 ? "Confirm Your Order" : "High-Value Order Verification"}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        <div
          className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm ${
            isExpired
              ? "border-rose-200 bg-rose-50 text-rose-800"
              : "border-ink-200 bg-cream text-ink-700"
          }`}
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <Clock className="h-4 w-4" />
            {isExpired ? "Confirmation expired" : "Confirmation expires in"}
          </span>
          {isExpired ? (
            <Button size="sm" variant="secondary" onClick={onRefreshPreview}>
              Refresh Preview
            </Button>
          ) : (
            <span className="font-bold tabular-nums">{formatCountdown(secondsLeft)}</span>
          )}
        </div>

        {step === 1 ? (
          <>
            <div className="rounded-xl border border-ink-200 p-4">
              <p className="text-sm font-bold text-ink-900">{preview.restaurant.name}</p>
              <p className="text-xs text-ink-600">
                {preview.delivery_city}
                {preview.delivery_address ? ` • ${preview.delivery_address}` : ""}
                {" • "}Est. {preview.restaurant.estimated_delivery_mins} min
              </p>

              <ul className="mt-3 divide-y divide-ink-100 text-sm">
                {preview.items.map((item) => (
                  <li key={item.dish_id} className="flex items-center justify-between gap-3 py-2">
                    <span className="flex items-center gap-2.5 text-ink-800">
                      <DishThumbnail dishName={item.name} size="xs" />
                      <span>
                        <span className="font-semibold">{item.quantity}×</span> {item.name}
                      </span>
                    </span>
                    <span className="tabular-nums text-ink-700">
                      {formatPaiseToINR(item.line_total_paise)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <PricingBreakdown pricing={preview.pricing} />

            {requiresHighValue ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-900">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div>
                  <p className="font-semibold">Additional Confirmation Required</p>
                  <p className="mt-0.5 text-xs text-amber-800">
                    This order exceeds ₹2,000. Clicking continue will open a second explicit
                    confirmation step before placing your order.
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-emerald-700">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>Verified against your dietary, allergen, and budget preferences.</span>
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button
                onClick={handleStepOneClick}
                disabled={isExpired || isSubmitting}
                size="lg"
              >
                {isSubmitting
                  ? "Placing Order..."
                  : requiresHighValue
                    ? "Continue to High-Value Confirmation"
                    : `Confirm & Place Order • ${formatPaiseToINR(preview.pricing.grand_total_paise)}`}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
              <div className="flex items-center gap-2 font-bold">
                <AlertTriangle className="h-5 w-5 text-amber-600" />
                <span>Order Total Exceeds ₹2,000</span>
              </div>
              <p className="mt-2 text-sm">
                Please double-check your order from{" "}
                <span className="font-semibold">{preview.restaurant.name}</span> totaling{" "}
                <span className="font-bold tabular-nums">
                  {formatPaiseToINR(preview.pricing.grand_total_paise)}
                </span>
                .
              </p>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-ink-200 bg-white p-3.5 text-sm text-ink-800">
              <input
                type="checkbox"
                checked={highValueChecked}
                onChange={(e) => setHighValueChecked(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500"
              />
              <span>
                I explicitly confirm this high-value order of{" "}
                <strong className="tabular-nums">
                  {formatPaiseToINR(preview.pricing.grand_total_paise)}
                </strong>{" "}
                (above ₹2,000).
              </span>
            </label>

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={() => setStep(1)} disabled={isSubmitting}>
                Back
              </Button>
              <Button
                variant="primary"
                size="lg"
                disabled={isExpired || isSubmitting || !highValueChecked}
                onClick={handleHighValueConfirm}
              >
                {isSubmitting ? "Placing Order..." : "Confirm High-Value Order"}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
