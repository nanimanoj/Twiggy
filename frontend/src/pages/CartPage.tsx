import { useState } from "react";
import { AlertTriangle, CheckCircle2, Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { DeliveryAddressMapPicker } from "../components/cart/DeliveryAddressMapPicker";
import { PricingBreakdown } from "../components/cart/PricingBreakdown";
import { Button } from "../components/common/Button";
import { DishThumbnail } from "../components/common/DishThumbnail";
import { EmptyState } from "../components/common/EmptyState";
import { ConfirmOrderModal } from "../components/orders/ConfirmOrderModal";
import { useAuth } from "../contexts/AuthContext";
import { useCart } from "../contexts/CartContext";
import { useToast } from "../contexts/ToastContext";
import { ApiError, apiRequest } from "../lib/apiClient";
import { formatPaiseToINR, formatReasonLabel } from "../lib/format";
import type { PreviewOrderResponse } from "../types/api";

export function CartPage() {
  const { user } = useAuth();
  const { cart, updateItem, removeItem, clearCart } = useCart();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [deliveryAddress, setDeliveryAddress] = useState(user?.profile.delivery_address || "");
  const [preview, setPreview] = useState<PreviewOrderResponse | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);

  const handlePreview = async () => {
    setIsPreviewing(true);
    try {
      const res = await apiRequest<PreviewOrderResponse>("/api/orders/preview", {
        method: "POST",
        body: { delivery_address: deliveryAddress.trim() || null },
      });
      setPreview(res);
      setIsModalOpen(true);
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Could not generate preview.");
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleConfirmPlaceOrder = async (args: {
    confirmationId: string;
    confirmHighValue: boolean;
    deliveryAddress?: string | null;
  }) => {
    if (!preview) return;
    setIsModalOpen(false);
    navigate("/payment", {
      state: {
        preview,
        confirmHighValue: args.confirmHighValue,
        deliveryAddress: args.deliveryAddress || null,
      },
    });
  };

  if (!cart || cart.items.length === 0) {
    return (
      <div className="mx-auto max-w-2xl">
        <h1 className="mb-4 text-2xl font-extrabold text-ink-900">Your Cart</h1>
        <EmptyState
          icon={<ShoppingBag className="h-6 w-6" />}
          title="Your cart is empty"
          description="Discover safe dishes from open restaurants or ask Twiggy AI."
          action={
            <Link to="/">
              <Button>Browse Restaurants</Button>
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink-900">Checkout</h1>
          {cart.restaurant ? (
            <p className="text-sm text-ink-600">
              {cart.restaurant.name} • {cart.restaurant.city}
              {cart.restaurant.estimated_delivery_mins
                ? ` • Est. ${cart.restaurant.estimated_delivery_mins} min`
                : ""}
            </p>
          ) : null}
        </div>
        <Button
          variant="ghost"
          onClick={async () => {
            await clearCart();
            pushToast("info", "Cart cleared.");
          }}
        >
          Clear Cart
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          {!cart.is_safe ? (
            <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
              <p>Remove blocked items before previewing your order.</p>
            </div>
          ) : null}

          <div className="divide-y divide-orange-100/70 rounded-2xl border border-ink-200/80 bg-white shadow-sm shadow-ink/5">
            {cart.items.map((item) => (
              <div key={item.item_id} className="flex items-center justify-between gap-4 p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <DishThumbnail dishName={item.name} size="md" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-ink-900">{item.name}</p>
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

                <div className="flex items-center gap-3">
                  <div className="inline-flex items-center gap-2 rounded-lg border border-ink-200 bg-cream px-1.5 py-1">
                    <button
                      type="button"
                      onClick={() =>
                        void updateItem(item.item_id, item.quantity - 1).catch((err) =>
                          pushToast("error", err instanceof ApiError ? err.message : "Update failed.")
                        )
                      }
                      aria-label={`Decrease quantity of ${item.name}`}
                      className="rounded p-0.5 transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="w-6 text-center text-xs font-bold tabular-nums">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void updateItem(item.item_id, item.quantity + 1).catch((err) =>
                          pushToast("error", err instanceof ApiError ? err.message : "Update failed.")
                        )
                      }
                      aria-label={`Increase quantity of ${item.name}`}
                      className="rounded p-0.5 transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <span className="w-20 text-right text-sm font-bold tabular-nums text-ink-900">
                    {formatPaiseToINR(item.line_total_paise)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void removeItem(item.item_id).catch((err) =>
                        pushToast("error", err instanceof ApiError ? err.message : "Remove failed.")
                      )
                    }
                    className="rounded p-1 text-ink-400 transition hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                    aria-label={`Remove ${item.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm">
            <label
              htmlFor="checkout-address"
              className="mb-1.5 block text-xs font-semibold text-ink-700"
            >
              Delivery Address (optional)
            </label>
            <input
              id="checkout-address"
              type="text"
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
              placeholder="Apartment, street, landmark"
              className="w-full rounded-xl border border-ink-300 px-3.5 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
            />
            <DeliveryAddressMapPicker
              city={cart.restaurant?.city || user?.profile.city || "Hyderabad"}
              onSelectAddress={({ address }) => {
                setDeliveryAddress(address);
                pushToast("success", "Delivery address selected on map.");
              }}
            />
          </div>
        </div>

        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-ink-200/80 bg-white p-5 shadow-sm shadow-ink/5 space-y-4">
            <h2 className="text-base font-bold text-ink-900">Order Summary</h2>
            <PricingBreakdown pricing={cart.pricing} />

            {cart.budget.limit_paise !== null ? (
              <div
                className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs font-semibold ${
                  cart.budget.within_budget
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-rose-200 bg-rose-50 text-rose-800"
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {cart.budget.within_budget ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : (
                    <AlertTriangle className="h-4 w-4" />
                  )}
                  Budget {formatPaiseToINR(cart.budget.limit_paise)}
                </span>
                <span className="tabular-nums">
                  {cart.budget.within_budget
                    ? `${formatPaiseToINR(cart.budget.remaining_paise ?? 0)} remaining`
                    : `Over by ${formatPaiseToINR(cart.budget.overage_paise)}`}
                </span>
              </div>
            ) : null}

            {cart.requires_high_value_confirmation ? (
              <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Order exceeds ₹2,000. You will be asked for a second explicit confirmation before
                placement.
              </p>
            ) : null}

            <Button
              size="lg"
              className="w-full"
              disabled={isPreviewing || !cart.is_safe || !cart.budget.within_budget}
              onClick={handlePreview}
            >
              {isPreviewing ? "Preparing Preview..." : "Preview Order & Confirm"}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmOrderModal
        preview={preview}
        open={isModalOpen}
        isSubmitting={false}
        onClose={() => setIsModalOpen(false)}
        onRefreshPreview={handlePreview}
        onConfirmPlaceOrder={handleConfirmPlaceOrder}
      />
    </div>
  );
}
