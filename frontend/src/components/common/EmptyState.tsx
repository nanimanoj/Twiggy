import type { ReactNode } from "react";

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-ink-300/90 bg-white/90 px-6 py-14 text-center shadow-sm shadow-ink/5">
      <div className="mb-3.5 flex h-14 w-14 items-center justify-center rounded-2xl border border-brand-100 bg-gradient-to-br from-brand-50 to-magic-soft text-brand-600 shadow-sm">
        {icon}
      </div>
      <h3 className="text-base font-extrabold tracking-tight text-ink-900">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-ink-600">{description}</p>
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}

export function CardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col overflow-hidden rounded-3xl border border-ink-200/80 bg-white shadow-sm shadow-ink/5"
    >
      <div className="tg-shimmer aspect-[16/10] w-full bg-cream-200/80" />
      <div className="space-y-2.5 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="tg-shimmer h-4 w-3/5 rounded-full bg-ink-200/70" />
          <div className="tg-shimmer h-5 w-12 rounded-full bg-ink-100" />
        </div>
        <div className="tg-shimmer h-3 w-2/5 rounded-full bg-ink-100" />
        <div className="tg-shimmer h-3 w-full rounded-full bg-ink-100" />
        <div className="tg-shimmer h-3 w-4/5 rounded-full bg-ink-100" />
        <div className="mt-3 flex items-center justify-between border-t border-ink-100 pt-3">
          <div className="tg-shimmer h-3 w-20 rounded-full bg-ink-100" />
          <div className="tg-shimmer h-5 w-24 rounded-full bg-magic-soft" />
        </div>
      </div>
    </div>
  );
}
