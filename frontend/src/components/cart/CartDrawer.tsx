import { AlertTriangle, CheckCircle2, Clock, Minus, Plus, ShoppingBag, Trash2, X } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { useCart } from "../../contexts/CartContext";
import { useToast } from "../../contexts/ToastContext";
import { ApiError } from "../../lib/apiClient";
import { formatPaiseToINR, formatReasonLabel } from "../../lib/format";
import { Button } from "../common/Button";
import { DishThumbnail } from "../common/DishThumbnail";
import { PricingBreakdown } from "./PricingBreakdown";

export function CartDrawer() {
  const { cart, isDrawerOpen, setDrawerOpen, updateItem, removeItem, clearCart } = useCart();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  if (!isDrawerOpen) return null;

  const handleQty = async (itemId: string, nextQty: number) => {
    try {
      await updateItem(itemId, nextQty);
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Could not update quantity.");
    }
  };

  const handleRemove = async (itemId: string) => {
    try {
      await removeItem(itemId);
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Could not remove item.");
    }
  };

  const handleClear = async () => {
    try {
      await clearCart();
      pushToast("info", "Cart cleared.");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Could not clear cart.");
    }
  };

  const budgetLimit = cart?.budget.limit_paise ?? null;
  const grandTotal = cart?.pricing.grand_total_paise ?? 0;
  const budgetPct =
    budgetLimit && budgetLimit > 0 ? Math.min(100, Math.round((grandTotal / budgetLimit) * 100)) : 0;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-ink-900/40 backdrop-blur-[1px]">
      <div
        className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl"
        role="dialog"
        aria-label="Shopping cart"
      >
        <div className="flex items-center justify-between border-b border-ink-200/80 bg-cream px-5 py-4">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-5 w-5 text-brand-500" />
            <h2 className="text-base font-bold text-ink-900">Your Cart</h2>
            {cart && cart.item_count > 0 ? (
              <span className="rounded-full bg-brand-100 px-2 py-0.5 text-xs font-semibold text-brand-700">
                {cart.item_count}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            className="rounded-lg p-1 text-ink-500 hover:bg-ink-100"
            aria-label="Close cart"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {!cart || cart.items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-ink-100 text-ink-500">
                <ShoppingBag className="h-6 w-6" />
              </div>
              <p className="text-sm font-semibold text-ink-900">Your cart is empty</p>
              <p className="mt-1 text-xs text-ink-500">
                Browse safe restaurants or ask Twiggy to build a meal.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {cart.restaurant ? (
                <div className="flex items-center justify-between rounded-xl bg-cream px-3.5 py-2.5">
                  <div>
                    <p className="text-sm font-semibold text-ink-900">{cart.restaurant.name}</p>
                    <p className="flex items-center gap-1 text-xs text-ink-600">
                      <Clock className="h-3.5 w-3.5" />
                      Est. {cart.restaurant.estimated_delivery_mins ?? "—"} min
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleClear}
                    className="text-xs font-medium text-rose-600 hover:underline"
                  >
                    Clear
                  </button>
                </div>
              ) : null}

              {!cart.is_safe ? (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>
                    Some items no longer match your safety profile. Remove them before placing an
                    order.
                  </p>
                </div>
              ) : null}

              <ul className="divide-y divide-ink-100">
                {cart.items.map((item) => (
                  <li key={item.item_id} className="py-3">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <DishThumbnail dishName={item.name} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink-900">{item.name}</p>
                          <p className="text-xs text-ink-500 tabular-nums">
                            {formatPaiseToINR(item.unit_price_paise)} each
                          </p>
                          {!item.is_safe_for_user ? (
                            <p className="mt-1 text-xs font-medium text-rose-600">
                              {item.blocked_reasons.map(formatReasonLabel).join(" • ")}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemove(item.item_id)}
                        className="rounded p-1 text-ink-400 hover:bg-rose-50 hover:text-rose-600"
                        aria-label={`Remove ${item.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-2 flex items-center justify-between">
                      <div className="inline-flex items-center gap-2 rounded-lg border border-ink-200 bg-cream px-1.5 py-1">
                        <button
                          type="button"
                          onClick={() => handleQty(item.item_id, item.quantity - 1)}
                          className="rounded p-0.5 text-ink-700 hover:bg-white"
                          aria-label={`Decrease quantity of ${item.name}`}
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-6 text-center text-xs font-bold tabular-nums">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleQty(item.item_id, item.quantity + 1)}
                          className="rounded p-0.5 text-ink-700 hover:bg-white"
                          aria-label={`Increase quantity of ${item.name}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <span className="text-sm font-semibold tabular-nums text-ink-900">
                        {formatPaiseToINR(item.line_total_paise)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>

              <PricingBreakdown pricing={cart.pricing} />

              {budgetLimit !== null ? (
                <div className="rounded-xl border border-ink-200 p-3.5 text-xs">
                  <div className="mb-1.5 flex items-center justify-between font-medium">
                    <span className="inline-flex items-center gap-1 text-ink-700">
                      {cart.budget.within_budget ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                      )}
                      Budget {formatPaiseToINR(budgetLimit)}
                    </span>
                    <span
                      className={`tabular-nums ${
                        cart.budget.within_budget ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {cart.budget.within_budget
                        ? `${formatPaiseToINR(cart.budget.remaining_paise ?? 0)} left`
                        : `Over by ${formatPaiseToINR(cart.budget.overage_paise)}`}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-ink-100">
                    <div
                      className={`h-full transition-all ${
                        cart.budget.within_budget ? "bg-emerald-500" : "bg-rose-500"
                      }`}
                      style={{ width: `${budgetPct}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {cart.requires_high_value_confirmation ? (
                <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  Orders above ₹2,000 require a second explicit confirmation at checkout.
                </p>
              ) : null}
            </div>
          )}
        </div>

        {cart && cart.items.length > 0 ? (
          <div className="border-t border-ink-100 p-4">
            <Button
              size="lg"
              className="w-full"
              onClick={() => {
                setDrawerOpen(false);
                navigate("/cart");
              }}
            >
              Review & Checkout • {formatPaiseToINR(cart.pricing.grand_total_paise)}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
