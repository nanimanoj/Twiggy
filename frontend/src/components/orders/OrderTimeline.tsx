import { Check, XCircle } from "lucide-react";

import { ORDER_STAGES } from "../../lib/constants";
import { formatDateTime } from "../../lib/format";
import type { TimelineEntry } from "../../types/api";

const LABELS: Record<string, string> = {
  PLACED: "Order Placed",
  CONFIRMED: "Confirmed",
  PREPARING: "Preparing",
  READY_FOR_PICKUP: "Ready for Pickup",
  OUT_FOR_DELIVERY: "Out for Delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export function OrderTimeline({
  status,
  timeline,
}: {
  status: string;
  timeline: TimelineEntry[];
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
            <div key={entry.status} className="flex justify-between">
              <span className="font-medium">{LABELS[entry.status] || entry.status}</span>
              <span>{formatDateTime(entry.timestamp)}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const activeIndex = ORDER_STAGES.indexOf(status as (typeof ORDER_STAGES)[number]);

  return (
    <ol className="space-y-4">
      {ORDER_STAGES.map((stage, idx) => {
        const done = idx <= activeIndex;
        const ts = byStatus.get(stage);
        return (
          <li key={stage} className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                done
                  ? "border-emerald-600 bg-emerald-600 text-white"
                  : "border-ink-300 bg-white text-ink-400"
              }`}
            >
              {done ? <Check className="h-3.5 w-3.5" /> : idx + 1}
            </div>
            <div className="flex-1">
              <p className={`text-sm font-semibold ${done ? "text-ink-900" : "text-ink-400"}`}>
                {LABELS[stage] || stage}
              </p>
              {ts ? <p className="text-xs text-ink-500">{formatDateTime(ts)}</p> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
