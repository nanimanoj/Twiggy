import { Check, ChefHat, PackageCheck, Truck, XCircle, CheckCircle2 } from "lucide-react";

import { formatDateTime } from "../../lib/format";
import type { TimelineEntry } from "../../types/api";

interface StageDef {
  key: string;
  label: string;
  subtitle: string;
  Icon: typeof Check;
}

const TRACKING_STAGES: StageDef[] = [
  { key: "CONFIRMED", label: "Confirmed", subtitle: "Order accepted", Icon: CheckCircle2 },
  { key: "PREPARING", label: "Preparing", subtitle: "Cooking your food", Icon: ChefHat },
  {
    key: "READY_FOR_PICKUP",
    label: "Ready for pickup",
    subtitle: "Packed & waiting",
    Icon: PackageCheck,
  },
  {
    key: "OUT_FOR_DELIVERY",
    label: "Out for delivery",
    subtitle: "Rider on the way",
    Icon: Truck,
  },
  { key: "DELIVERED", label: "Delivered", subtitle: "Enjoy your meal", Icon: Check },
];

const ORDER_RANK: Record<string, number> = {
  PLACED: -1,
  CONFIRMED: 0,
  PREPARING: 1,
  READY_FOR_PICKUP: 2,
  OUT_FOR_DELIVERY: 3,
  DELIVERED: 4,
};

export function TrackingTimeline({
  status,
  timeline,
  placedAt,
}: {
  status: string;
  timeline: TimelineEntry[];
  placedAt?: string;
}) {
  const byStatus = new Map(timeline.map((t) => [t.status, t.timestamp]));

  if (status === "CANCELLED") {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4">
        <div className="flex items-center gap-2 text-sm font-bold text-rose-800">
          <XCircle className="h-5 w-5" />
          <span>Order Cancelled</span>
        </div>
        <div className="mt-3 space-y-2 text-xs text-rose-700">
          {timeline.map((entry) => (
            <div key={entry.status} className="flex justify-between gap-2">
              <span className="font-semibold">{entry.status.replaceAll("_", " ")}</span>
              <span className="tabular-nums">{formatDateTime(entry.timestamp)}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const activeIdx = ORDER_RANK[status] ?? -1;

  return (
    <div className="space-y-4">
      {status === "PLACED" && placedAt ? (
        <div className="rounded-xl border border-magic-border bg-magic-soft px-3.5 py-2 text-xs font-medium text-ink">
          Order placed at <span className="font-semibold tabular-nums">{formatDateTime(placedAt)}</span> — awaiting restaurant confirmation.
        </div>
      ) : null}

      <ol className="grid gap-3 md:grid-cols-5 md:gap-2">
        {TRACKING_STAGES.map((stage, idx) => {
          const isCompleted = idx < activeIdx || status === "DELIVERED";
          const isCurrent = idx === activeIdx && status !== "DELIVERED";
          const isActive = isCompleted || isCurrent;
          const ts = byStatus.get(stage.key);
          const StageIcon = stage.Icon;

          return (
            <li
              key={stage.key}
              className={`relative flex items-start gap-3 rounded-2xl border p-3 transition md:flex-col md:items-center md:text-center ${
                isCurrent
                  ? "border-brand-500 bg-brand-50/70 shadow-sm shadow-brand-500/10"
                  : isCompleted
                    ? "border-ink-200 bg-white"
                    : "border-ink-200/70 bg-cream-100/60"
              }`}
              aria-current={isCurrent ? "step" : undefined}
            >
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 transition ${
                  isCurrent
                    ? "border-brand-500 bg-brand-500 text-white ring-4 ring-magic/50"
                    : isCompleted
                      ? "border-brand-500 bg-brand-500 text-white"
                      : "border-ink-300 bg-white text-ink-400"
                }`}
              >
                <StageIcon className="h-4 w-4" />
              </div>

              <div className="min-w-0 flex-1">
                <p
                  className={`text-xs font-bold leading-snug ${
                    isActive ? "text-ink" : "text-ink-400"
                  }`}
                >
                  {stage.label}
                </p>
                <p className="mt-0.5 text-[11px] text-ink-500">{stage.subtitle}</p>
                {ts ? (
                  <p className="mt-1 text-[10px] font-medium tabular-nums text-brand-700">
                    {formatDateTime(ts)}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
