import { Flame, Plus, ShieldAlert, Star } from "lucide-react";

import { formatPaiseToINR, formatReasonLabel } from "../../lib/format";
import type { Dish } from "../../types/api";
import { Badge, DietDot } from "../common/Badge";
import { Button } from "../common/Button";
import { DishThumbnail } from "../common/DishThumbnail";

export function DishCard({
  dish,
  isAdding,
  onAdd,
}: {
  dish: Dish;
  isAdding: boolean;
  onAdd: (dish: Dish) => void;
}) {
  const canOrder = dish.is_safe_for_user && dish.is_available;

  return (
    <div
      className={`group flex flex-col justify-between rounded-2xl border p-4 transition-all duration-200 ${
        canOrder
          ? "border-ink-200/80 bg-white shadow-sm shadow-ink/5 hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md hover:shadow-ink/10"
          : "border-rose-200 bg-rose-50/50"
      }`}
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <DishThumbnail dishName={dish.name} size="lg" />
            <div>
              <div className="flex items-center gap-1.5">
                <DietDot vegType={dish.veg_type} />
                <h4 className="text-sm font-bold text-ink-900">{dish.name}</h4>
              </div>
              <p className="mt-1 text-sm font-semibold tabular-nums text-ink-800">
                {formatPaiseToINR(dish.price_paise)}
              </p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-ink-100 px-2 py-0.5 text-xs font-semibold text-ink-700 tabular-nums">
            <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
            {dish.rating.toFixed(1)}
          </span>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {dish.jain_friendly ? <Badge variant="jain">Jain Friendly</Badge> : null}
          <Badge variant="neutral">
            <Flame className="h-3 w-3 text-brand-500" />
            Spice {dish.spice_level}/5
          </Badge>
          <Badge variant="neutral">{dish.prep_minutes} min prep</Badge>
          {dish.allergens === null ? (
            <Badge variant="warning">Allergens Unverified</Badge>
          ) : dish.allergens.length > 0 ? (
            <Badge variant="warning">Allergens: {dish.allergens.join(", ")}</Badge>
          ) : (
            <Badge variant="veg">No listed allergens</Badge>
          )}
        </div>

        {!canOrder ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {dish.blocked_reasons.map((reason) => (
              <Badge key={reason} variant="danger">
                <ShieldAlert className="h-3 w-3" />
                {formatReasonLabel(reason)}
              </Badge>
            ))}
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex justify-end">
        <Button
          size="sm"
          disabled={!canOrder || isAdding}
          onClick={() => onAdd(dish)}
          variant={canOrder ? "primary" : "secondary"}
        >
          {canOrder ? (
            <>
              <Plus className="h-3.5 w-3.5" />
              {isAdding ? "Adding..." : "Add to Cart"}
            </>
          ) : (
            "Blocked"
          )}
        </Button>
      </div>
    </div>
  );
}
