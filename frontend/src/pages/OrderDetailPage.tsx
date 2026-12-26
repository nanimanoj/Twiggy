import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Clock, MapPin, RefreshCw } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { Badge } from "../components/common/Badge";
import { Button } from "../components/common/Button";
import { DishThumbnail } from "../components/common/DishThumbnail";
import { CardSkeleton } from "../components/common/EmptyState";
import { CancelOrderModal } from "../components/orders/CancelOrderModal";
import { OrderTimeline } from "../components/orders/OrderTimeline";
import { useToast } from "../contexts/ToastContext";
import { ApiError, apiRequest } from "../lib/apiClient";
import { formatDateTime, formatPaiseToINR } from "../lib/format";
import type { OrderResponse } from "../types/api";

export function OrderDetailPage() {
  const { orderId = "" } = useParams();
  const { pushToast } = useToast();

  const [order, setOrder] = useState<OrderResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);

  const loadOrder = useCallback(
    async (silent = false) => {
      if (!orderId) return;
      if (!silent) setIsLoading(true);
      setError(null);
      try {
        const res = await apiRequest<OrderResponse>(
          `/api/orders/${encodeURIComponent(orderId)}`
        );
        setOrder(res);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Order not found.");
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [orderId]
  );

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  // Poll simulated status updates every 15 seconds while order is active
  useEffect(() => {
    if (!order || order.status === "DELIVERED" || order.status === "CANCELLED") return;
    const timer = window.setInterval(() => {
      void loadOrder(true);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [order, loadOrder]);

  const handleCancel = async (reason: string) => {
    if (!order) return;
    setIsCancelling(true);
    try {
      const updated = await apiRequest<OrderResponse>(
        `/api/orders/${encodeURIComponent(order.order_id)}/cancel`,
        {
          method: "POST",
          body: { reason: reason || null },
        }
      );
      setOrder(updated);
      setCancelOpen(false);
      pushToast("info", "Order cancelled.");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Could not cancel order.");
    } finally {
      setIsCancelling(false);
    }
  };

  if (isLoading) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Link to="/orders" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600">
          <ArrowLeft className="h-4 w-4" />
          Back to Orders
        </Link>
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          {error || "Order not found."}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/orders"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-600 hover:text-brand-600"
        >
          <ArrowLeft className="h-4 w-4" />
          All Orders
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/orders/${encodeURIComponent(order.order_id)}/track`}>
            <Button size="sm">
              <MapPin className="h-3.5 w-3.5" />
              Open Live Tracking
            </Button>
          </Link>
          <Button variant="secondary" size="sm" onClick={() => void loadOrder(true)}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          {order.can_cancel ? (
            <Button variant="danger" size="sm" onClick={() => setCancelOpen(true)}>
              Cancel Order
            </Button>
          ) : null}
        </div>
      </div>

      <div className="rounded-3xl border border-ink-200/80 bg-white p-6 shadow-sm shadow-ink/5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">
              {order.order_number}
            </p>
            <h1 className="mt-1 text-2xl font-extrabold text-ink-900">
              {order.restaurant_name || order.restaurant_id}
            </h1>
            <p className="mt-1 text-sm text-ink-600">
              Placed {formatDateTime(order.placed_at)} • {order.delivery_city}
              {order.delivery_address ? ` • ${order.delivery_address}` : ""}
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <Badge
              variant={
                order.status === "CANCELLED"
                  ? "danger"
                  : order.status === "DELIVERED"
                    ? "veg"
                    : "brand"
              }
            >
              {order.status}
            </Badge>
            {order.status !== "CANCELLED" && order.status !== "DELIVERED" ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-600 tabular-nums">
                <Clock className="h-3.5 w-3.5" />
                ETA ~{order.estimated_delivery_mins} min
              </span>
            ) : null}
          </div>
        </div>

        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <div>
            <h2 className="mb-3 text-sm font-bold text-ink-900">Live Status</h2>
            <OrderTimeline status={order.status} timeline={order.timeline} />
          </div>

          <div className="space-y-4">
            <h2 className="text-sm font-bold text-ink-900">Order Snapshot</h2>
            <ul className="divide-y divide-ink-100 rounded-xl border border-ink-200 p-3 text-sm">
              {order.items.map((item) => (
                <li key={item.dish_id} className="flex items-center justify-between gap-2.5 py-2">
                  <span className="flex items-center gap-2.5">
                    <DishThumbnail dishName={item.name} size="xs" />
                    <span>
                      <strong>{item.quantity}×</strong> {item.name}
                    </span>
                  </span>
                  <span className="tabular-nums">{formatPaiseToINR(item.line_total_paise)}</span>
                </li>
              ))}
            </ul>
            <div className="space-y-1.5 rounded-xl border border-ink-200 bg-cream p-4 text-sm tabular-nums">
              <div className="flex justify-between text-ink-600">
                <span>Subtotal</span>
                <span>{formatPaiseToINR(order.subtotal_paise)}</span>
              </div>
              <div className="flex justify-between text-ink-600">
                <span>Tax</span>
                <span>{formatPaiseToINR(order.tax_paise)}</span>
              </div>
              <div className="flex justify-between text-ink-600">
                <span>Delivery Fee</span>
                <span>{formatPaiseToINR(order.delivery_fee_paise)}</span>
              </div>
              <div className="flex justify-between border-t border-ink-200 pt-2 text-base font-bold text-ink-900">
                <span>Grand Total</span>
                <span>{formatPaiseToINR(order.grand_total_paise)}</span>
              </div>
            </div>
            {order.refund_status ? (
              <p className="text-xs font-medium text-emerald-700">
                Refund status: {order.refund_status}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      <CancelOrderModal
        open={cancelOpen}
        orderNumber={order.order_number}
        isSubmitting={isCancelling}
        onClose={() => setCancelOpen(false)}
        onConfirm={handleCancel}
      />
    </div>
  );
}
