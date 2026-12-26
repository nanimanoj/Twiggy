import type { ReactNode } from "react";

type BadgeVariant = "veg" | "jain" | "egg" | "nonveg" | "warning" | "neutral" | "brand" | "danger";

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  veg: "bg-emerald-50 text-emerald-700 border-emerald-200",
  jain: "bg-teal-50 text-teal-700 border-teal-200",
  egg: "bg-amber-50 text-amber-700 border-amber-200",
  nonveg: "bg-rose-50 text-rose-700 border-rose-200",
  warning: "bg-amber-50 text-amber-800 border-amber-300",
  danger: "bg-rose-50 text-rose-700 border-rose-200",
  brand: "bg-brand-50 text-brand-700 border-brand-200",
  neutral: "bg-ink-100 text-ink-700 border-ink-200",
};

export function Badge({
  children,
  variant = "neutral",
  className = "",
}: {
  children: ReactNode;
  variant?: BadgeVariant;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${VARIANT_CLASSES[variant]} ${className}`}
    >
      {children}
    </span>
  );
}

export function DietDot({ vegType }: { vegType: "veg" | "egg" | "nonveg" }) {
  const border =
    vegType === "veg"
      ? "border-emerald-600"
      : vegType === "egg"
        ? "border-amber-500"
        : "border-rose-600";
  const dot =
    vegType === "veg"
      ? "bg-emerald-600"
      : vegType === "egg"
        ? "bg-amber-500"
        : "bg-rose-600";
  const label = vegType === "veg" ? "Vegetarian" : vegType === "egg" ? "Eggetarian" : "Non-veg";

  return (
    <span
      title={label}
      aria-label={label}
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border ${border}`}
    >
      <span className={`h-2 w-2 rounded-full ${dot}`} />
    </span>
  );
}
