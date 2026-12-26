import { formatPaiseToINR } from "../../lib/format";
import type { PricingOut } from "../../types/api";

export function PricingBreakdown({ pricing }: { pricing: PricingOut }) {
  return (
    <div className="space-y-2 rounded-xl border border-ink-200/80 bg-cream p-4 text-sm tabular-nums">
      <div className="flex justify-between text-ink-700">
        <span>Item Subtotal</span>
        <span>{formatPaiseToINR(pricing.subtotal_paise)}</span>
      </div>
      <div className="flex justify-between text-ink-700">
        <span>Tax ({pricing.tax_rate_percent}%)</span>
        <span>{formatPaiseToINR(pricing.tax_paise)}</span>
      </div>
      <div className="flex justify-between text-ink-700">
        <span>Delivery / Platform Fee</span>
        <span>{formatPaiseToINR(pricing.delivery_fee_paise)}</span>
      </div>
      <div className="border-t border-ink-200 pt-2 flex justify-between text-base font-bold text-ink-900">
        <span>Grand Total</span>
        <span>{formatPaiseToINR(pricing.grand_total_paise)}</span>
      </div>
    </div>
  );
}
