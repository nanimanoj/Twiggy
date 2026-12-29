import { useCallback, useEffect, useState } from "react";
import { AlertCircle, ChevronRight, MapPin, ReceiptText, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";

import { Badge } from "../components/common/Badge";
import { Button } from "../components/common/Button";
import { DishThumbnail } from "../components/common/DishThumbnail";
import { CardSkeleton, EmptyState } from "../components/common/EmptyState";
import { ApiError, apiRequest } from "../lib/apiClient";
import { formatDateTime, formatPaiseToINR } from "../lib/format";
import type { OrderListResponse, OrderResponse } from "../types/api";

function statusVariant(status: string): "veg" | "warning" | "danger" | "brand" | "neutral" {
  if (status === "DELIVERED") return "veg";
  if (status === "CANCELLED") return "danger";
  if (status === "PREPARING" || status === "READY_FOR_PICKUP" || status === "OUT_FOR_DELIVERY") return "brand";
  return "warning";
}

export function OrdersPage() {
  const [orders, setOrders] = useState<OrderResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiRequest<OrderListResponse>("/api/orders?limit=30");
      setOrders(res.orders);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load orders.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink-900">Your Orders</h1>
        <p className="text-sm text-ink-600">Track progress or review past order snapshots.</p>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800 shadow-sm"
        >
          <span className="inline-flex items-center gap-2.5">
            <AlertCircle className="h-5 w-5 shrink-0 text-rose-600" />
            {error}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadOrders()}
            className="rounded-full border-rose-200 bg-white text-rose-700 hover:bg-rose-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Try again
          </Button>
        </div>
      ) : isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<ReceiptText className="h-6 w-6" />}
          title="No orders yet"
          description="Place your first order from Discover or using Ask to Genie."
          action={
            <Link to="/">
              <Button>Explore Restaurants</Button>
            </Link>
          }
        />
      ) : (
        <div className="space-y-3">
          {orders.map((order) => (
            <div
              key={order.order_id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-ink-200/80 bg-white p-5 shadow-sm shadow-ink/5 transition-all hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md"
            >
              <Link
                to={`/orders/${encodeURIComponent(order.order_id)}`}
                className="flex min-w-0 flex-1 items-center gap-3.5"
              >
                {order.items[0] ? <DishThumbnail dishName={order.items[0].name} size="md" /> : null}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-ink-900">
                      {order.restaurant_name || order.restaurant_id}
                    </span>
                    <Badge variant={statusVariant(order.status)}>
                      {order.status.replaceAll("_", " ")}
                    </Badge>
                    {order.high_value_confirmed ? (
                      <Badge variant="warning">High-Value Confirmed</Badge>
                    ) : null}
                  </div>
                  <p className="mt-1 truncate text-xs text-ink-600">
                    {order.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}
                  </p>
                  <p className="mt-0.5 text-[11px] text-ink-500">
                    {order.order_number} • {formatDateTime(order.placed_at)}
                  </p>
                </div>
              </Link>
              <div className="flex items-center gap-3">
                <span className="text-base font-bold tabular-nums text-ink-900">
                  {formatPaiseToINR(order.grand_total_paise)}
                </span>
                <Link to={`/orders/${encodeURIComponent(order.order_id)}/track`}>
                  <Button variant="secondary" size="sm">
                    <MapPin className="h-3.5 w-3.5 text-brand-500" />
                    Track Order
                  </Button>
                </Link>
                <Link
                  to={`/orders/${encodeURIComponent(order.order_id)}`}
                  aria-label={`View details for ${order.order_number}`}
                >
                  <ChevronRight className="h-5 w-5 text-ink-400" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
