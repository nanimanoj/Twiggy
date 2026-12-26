import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Bike,
  Clock,
  Info,
  LocateFixed,
  MapPin,
  RefreshCw,
  Route,
  Store,
} from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { Badge } from "../components/common/Badge";
import { Button } from "../components/common/Button";
import { DishThumbnail } from "../components/common/DishThumbnail";
import { CardSkeleton } from "../components/common/EmptyState";
import { CancelOrderModal } from "../components/orders/CancelOrderModal";
import { LiveTrackingMap, type UserGpsLocation } from "../components/orders/LiveTrackingMap";
import { TrackingTimeline } from "../components/orders/TrackingTimeline";
import { useToast } from "../contexts/ToastContext";
import { ApiError, apiRequest } from "../lib/apiClient";
import { formatDateTime, formatPaiseToINR } from "../lib/format";
import type { OrderResponse, OrderTrackingResponse } from "../types/api";

const REFRESH_INTERVAL_MS = 5000;

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function statusLabel(status: string): string {
  return status.replaceAll("_", " ");
}

function statusVariant(status: string): "veg" | "warning" | "danger" | "brand" | "neutral" {
  if (status === "DELIVERED") return "veg";
  if (status === "CANCELLED") return "danger";
  if (status === "PREPARING" || status === "READY_FOR_PICKUP" || status === "OUT_FOR_DELIVERY") {
    return "brand";
  }
  return "warning";
}

export function OrderTrackingPage() {
  const { orderId = "" } = useParams();
  const { pushToast } = useToast();

  const [tracking, setTracking] = useState<OrderTrackingResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [userLocation, setUserLocation] = useState<UserGpsLocation | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);

  useEffect(() => {
    if (!gpsEnabled) {
      setUserLocation(null);
      setGpsError(null);
      return;
    }
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGpsError("Geolocation is not supported in this browser.");
      setGpsEnabled(false);
      return;
    }
    setGpsError(null);
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setUserLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
        setGpsError(null);
      },
      (geoErr) => {
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setGpsError("Location permission denied. Allow location access in your browser settings.");
        } else if (geoErr.code === geoErr.POSITION_UNAVAILABLE) {
          setGpsError("GPS position unavailable. Make sure device location is turned on.");
        } else {
          setGpsError("Timed out waiting for a GPS fix. Try again outdoors or near a window.");
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [gpsEnabled]);

  const loadTracking = useCallback(
    async (silent = false) => {
      if (!orderId) return;
      if (silent) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);
      try {
        const res = await apiRequest<OrderTrackingResponse>(
          `/api/orders/${encodeURIComponent(orderId)}/tracking`
        );
        setTracking(res);
      } catch (err) {
        if (!silent) {
          setError(err instanceof ApiError ? err.message : "Could not load tracking details.");
        }
      } finally {
        if (silent) {
          setIsRefreshing(false);
        } else {
          setIsLoading(false);
        }
      }
    },
    [orderId]
  );

  useEffect(() => {
    void loadTracking();
  }, [loadTracking]);

  useEffect(() => {
    if (!tracking || tracking.status === "DELIVERED" || tracking.status === "CANCELLED") {
      return;
    }
    const timer = window.setInterval(() => {
      void loadTracking(true);
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [tracking, loadTracking]);

  const handleCancel = async (reason: string) => {
    if (!tracking) return;
    setIsCancelling(true);
    try {
      await apiRequest<OrderResponse>(
        `/api/orders/${encodeURIComponent(tracking.order_id)}/cancel`,
        {
          method: "POST",
          body: { reason: reason || null },
        }
      );
      setCancelOpen(false);
      pushToast("info", "Order cancelled.");
      await loadTracking(true);
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Could not cancel order.");
    } finally {
      setIsCancelling(false);
    }
  };

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  if (error || !tracking) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <Link
          to="/orders"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Orders
        </Link>
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          {error || "Order tracking is unavailable."}
        </div>
      </div>
    );
  }

  const isTerminal = tracking.status === "DELIVERED" || tracking.status === "CANCELLED";

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Top navigation & actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to={`/orders/${encodeURIComponent(tracking.order_id)}`}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-600 hover:text-brand-600"
          >
            <ArrowLeft className="h-4 w-4" />
            Order Details
          </Link>
          <span className="text-ink-300">•</span>
          <Link
            to="/orders"
            className="text-sm font-semibold text-ink-600 hover:text-brand-600"
          >
            All Orders
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={gpsEnabled ? "primary" : "secondary"}
            size="sm"
            onClick={() => setGpsEnabled((prev) => !prev)}
          >
            <LocateFixed className="h-3.5 w-3.5" />
            {gpsEnabled ? "Stop Live GPS" : "Use My Live GPS"}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadTracking(true)}
            disabled={isRefreshing}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          {tracking.can_cancel ? (
            <Button variant="danger" size="sm" onClick={() => setCancelOpen(true)}>
              Cancel Order
            </Button>
          ) : null}
        </div>
      </div>

      {gpsError ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          {gpsError}
        </div>
      ) : null}

      {/* Explicit live GPS vs simulated tracking disclosure */}
      {tracking.tracking_mode === "live_gps" ? (
        <div
          role="note"
          className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900"
        >
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-500" />
          <p className="flex-1 font-medium">
            <strong className="font-bold">Live Rider GPS Active:</strong> {tracking.disclaimer}
            {tracking.partner.updated_at
              ? ` Last ping: ${formatDateTime(tracking.partner.updated_at)}.`
              : ""}
          </p>
          {!isTerminal ? (
            <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
              Auto-refreshes every 5s
            </span>
          ) : null}
        </div>
      ) : (
        <div
          role="note"
          className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-magic-border bg-magic-soft px-4 py-3 text-xs text-ink"
        >
          <Info className="h-4 w-4 shrink-0 text-magic-dark" />
          <p className="flex-1 font-medium">
            <strong className="font-bold">Simulated Live Tracking:</strong> {tracking.disclaimer}{" "}
            {userLocation
              ? `Your live GPS destination is active (±${Math.round(userLocation.accuracy ?? 0)}m).`
              : "Click “Use My Live GPS” to show your real device location on the map."}
          </p>
          {!isTerminal ? (
            <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-ink-600">
              Auto-refreshes every 5s
            </span>
          ) : null}
        </div>
      )}

      {/* Header card with ETA & distance metrics */}
      <div className="rounded-3xl border border-ink-200/80 bg-white p-5 shadow-sm shadow-ink/5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-ink-500">
              {tracking.order_number}
            </p>
            <h1 className="mt-1 text-2xl font-extrabold text-ink">
              {tracking.restaurant.name}
            </h1>
            <p className="mt-1 text-sm text-ink-600">
              Placed {formatDateTime(tracking.placed_at)} • {tracking.delivery_city}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={statusVariant(tracking.status)}>
              {statusLabel(tracking.status)}
            </Badge>
            {tracking.tracking_mode === "live_gps" ? (
              <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-emerald-800">
                Live GPS
              </span>
            ) : (
              <span className="rounded-full border border-magic-border bg-magic-soft px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-ink">
                Simulated
              </span>
            )}
          </div>
        </div>

        {/* Key telemetry strip */}
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="flex items-center gap-3 rounded-2xl border border-ink-200/70 bg-cream p-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-500 text-white">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
                Estimated ETA
              </p>
              <p className="text-lg font-extrabold tabular-nums text-ink">
                {tracking.status === "DELIVERED"
                  ? "Arrived"
                  : tracking.status === "CANCELLED"
                    ? "Cancelled"
                    : `~${tracking.estimated_delivery_mins} min`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-2xl border border-ink-200/70 bg-cream p-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ink text-magic">
              <Route className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
                {userLocation ? "Distance to Your GPS" : "Remaining Distance"}
              </p>
              <p className="text-lg font-extrabold tabular-nums text-ink">
                {tracking.status === "CANCELLED"
                  ? "—"
                  : `${(userLocation
                      ? haversineKm(
                          tracking.partner.lat,
                          tracking.partner.lng,
                          userLocation.lat,
                          userLocation.lng
                        )
                      : tracking.remaining_distance_km
                    ).toFixed(2)} km`}
                <span className="ml-1 text-xs font-medium text-ink-500">
                  /{" "}
                  {(userLocation
                    ? haversineKm(
                        tracking.restaurant.lat,
                        tracking.restaurant.lng,
                        userLocation.lat,
                        userLocation.lng
                      )
                    : tracking.route_distance_km
                  ).toFixed(2)}{" "}
                  km
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-2xl border border-ink-200/70 bg-cream p-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-magic-border bg-magic text-ink">
              <Bike className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">
                Delivery Partner
              </p>
              <p className="truncate text-sm font-bold text-ink">{tracking.partner.name}</p>
              <p className="text-[11px] text-ink-500">{tracking.partner.vehicle}</p>
            </div>
          </div>
        </div>

        {/* Visual order timeline */}
        <div className="mt-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-ink">Order Progress</h2>
            {tracking.next_milestone && tracking.next_milestone_in_seconds ? (
              <span className="text-xs font-medium tabular-nums text-ink-500">
                Next: {statusLabel(tracking.next_milestone)} in ~
                {tracking.next_milestone_in_seconds}s
              </span>
            ) : null}
          </div>
          <TrackingTimeline
            status={tracking.status}
            timeline={tracking.timeline}
            placedAt={tracking.placed_at}
          />
        </div>
      </div>

      {/* Main two-column area: Map + Order/Delivery Info */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <LiveTrackingMap
            restaurant={tracking.restaurant}
            destination={tracking.destination}
            partner={tracking.partner}
            status={tracking.status}
            userLocation={userLocation}
          />
        </div>

        <div className="space-y-4 lg:col-span-5">
          {/* Delivery route summary */}
          <div className="rounded-3xl border border-ink-200/80 bg-white p-5 shadow-sm shadow-ink/5">
            <h2 className="mb-3 text-sm font-bold text-ink">Delivery Details</h2>
            <div className="space-y-3 text-sm">
              <div className="flex items-start gap-3">
                <Store className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
                <div>
                  <p className="font-semibold text-ink">{tracking.restaurant.name}</p>
                  <p className="text-xs text-ink-500">
                    {tracking.restaurant.city} •{" "}
                    <span className="tabular-nums">
                      {tracking.restaurant.lat.toFixed(4)}, {tracking.restaurant.lng.toFixed(4)}
                    </span>
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-ink" />
                <div>
                  <p className="font-semibold text-ink">
                    {tracking.delivery_address || `${tracking.delivery_city} (City Center)`}
                  </p>
                  <p className="text-xs text-ink-500">
                    {tracking.delivery_city}
                    {tracking.destination.is_city_center_approx
                      ? " • Approx. city-center map pin"
                      : ""}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Order items & totals */}
          <div className="rounded-3xl border border-ink-200/80 bg-white p-5 shadow-sm shadow-ink/5">
            <h2 className="mb-3 text-sm font-bold text-ink">Order Snapshot</h2>
            <ul className="divide-y divide-ink-100 text-sm">
              {tracking.items.map((item) => (
                <li key={item.dish_id} className="flex items-center justify-between gap-2.5 py-2">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <DishThumbnail dishName={item.name} size="xs" />
                    <span className="truncate">
                      <strong>{item.quantity}×</strong> {item.name}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums text-ink-700">
                    {formatPaiseToINR(item.line_total_paise)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-3 space-y-1.5 rounded-2xl border border-ink-200/70 bg-cream p-3.5 text-sm tabular-nums">
              <div className="flex justify-between text-ink-600">
                <span>Subtotal</span>
                <span>{formatPaiseToINR(tracking.subtotal_paise)}</span>
              </div>
              <div className="flex justify-between text-ink-600">
                <span>Tax</span>
                <span>{formatPaiseToINR(tracking.tax_paise)}</span>
              </div>
              <div className="flex justify-between text-ink-600">
                <span>Delivery Fee</span>
                <span>{formatPaiseToINR(tracking.delivery_fee_paise)}</span>
              </div>
              <div className="flex justify-between border-t border-ink-200 pt-2 text-base font-extrabold text-ink">
                <span>Grand Total</span>
                <span>{formatPaiseToINR(tracking.grand_total_paise)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <CancelOrderModal
        open={cancelOpen}
        orderNumber={tracking.order_number}
        isSubmitting={isCancelling}
        onClose={() => setCancelOpen(false)}
        onConfirm={handleCancel}
      />
    </div>
  );
}
