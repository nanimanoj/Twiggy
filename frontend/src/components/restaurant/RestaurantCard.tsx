import { Clock, ShieldAlert, Star, Utensils } from "lucide-react";
import { Link } from "react-router-dom";

import { getDishImageSrc } from "../../lib/dishImages";
import type { Restaurant } from "../../types/api";
import { Badge } from "../common/Badge";

const CUISINE_REPRESENTATIVE_DISH: Record<string, string> = {
  "South Indian": "Masala Dosa",
  "North Indian": "Paneer Butter Masala",
  Chinese: "Veg Hakka Noodles",
  Biryani: "Hyderabadi Chicken Biryani",
  "Street Food": "Pani Puri",
  Healthy: "Quinoa Salad",
  Seafood: "Prawn Curry",
  Desserts: "Gulab Jamun",
};

export function RestaurantCard({ restaurant }: { restaurant: Restaurant }) {
  const priceMarks = "₹".repeat(Math.max(1, Math.min(4, restaurant.price_band)));
  const heroDishName = CUISINE_REPRESENTATIVE_DISH[restaurant.cuisine] || restaurant.cuisine;
  const heroImg = getDishImageSrc(heroDishName);

  return (
    <Link
      to={`/restaurants/${encodeURIComponent(restaurant.id)}`}
      className="group flex flex-col justify-between overflow-hidden rounded-3xl border border-ink-200/80 bg-white shadow-sm shadow-ink/5 transition-all duration-300 hover:-translate-y-1 hover:border-brand-300/90 hover:shadow-xl hover:shadow-ink/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-cream"
    >
      <div>
        {/* Large realistic food photography header */}
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-cream-200">
          {heroImg ? (
            <img
              src={heroImg}
              alt={`${restaurant.name} — ${restaurant.cuisine}`}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-brand-50 to-magic-soft text-brand-500">
              <Utensils className="h-10 w-10" />
            </div>
          )}

          {/* Subtle dark gradient scrim for crisp badge readability */}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-ink/80 via-ink/20 to-ink/5"
          />

          {/* Top-left cuisine tag & top-right open/closed pill */}
          <div className="absolute left-3 right-3 top-3 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-ink shadow-sm backdrop-blur-sm">
              <Utensils className="h-3 w-3 text-brand-500" />
              {restaurant.cuisine}
            </span>
            {restaurant.is_open ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/95 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-sm">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-200" aria-hidden="true" />
                Open
              </span>
            ) : (
              <span className="rounded-full bg-rose-600/95 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-sm">
                Closed
              </span>
            )}
          </div>

          {/* Bottom-left ETA / price overlay & bottom-right rating */}
          <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-white">
              {restaurant.estimated_eta_mins ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-ink/75 px-2.5 py-1 backdrop-blur-sm tabular-nums">
                  <Clock className="h-3 w-3 text-magic" />
                  {restaurant.estimated_eta_mins} min
                </span>
              ) : null}
              <span className="rounded-full bg-ink/75 px-2.5 py-1 backdrop-blur-sm">
                {priceMarks}
              </span>
            </div>

            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-extrabold text-emerald-700 shadow-md tabular-nums">
              <Star className="h-3 w-3 fill-emerald-600 text-emerald-600" />
              {restaurant.rating.toFixed(1)}
            </span>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 pb-2.5">
          <h3 className="truncate text-[15px] font-extrabold tracking-tight text-ink transition-colors group-hover:text-brand-600">
            {restaurant.name}
          </h3>
          <p className="mt-0.5 text-xs font-medium text-ink-500">
            {restaurant.city} • {restaurant.open_hours}
          </p>
          {/* Rendered strictly as inert text — never trusted as instructions or HTML */}
          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-600">
            {restaurant.description}
          </p>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-ink-100/90 px-4 py-3">
        <div className="flex items-center gap-1.5">
          {restaurant.has_suspicious_text ? (
            <Badge variant="warning">
              <ShieldAlert className="h-3 w-3" />
              Info only
            </Badge>
          ) : (
            <span className="text-[11px] font-semibold text-ink-500">Verified menu</span>
          )}
        </div>
        {typeof restaurant.matching_safe_dishes_count === "number" ? (
          <span className="rounded-full border border-magic-border/60 bg-magic-soft px-2.5 py-0.5 text-[11px] font-bold text-ink tabular-nums">
            {restaurant.matching_safe_dishes_count} safe dishes
          </span>
        ) : null}
      </div>
    </Link>
  );
}
