import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Clock, RefreshCw, Search, ShieldAlert, Star, UtensilsCrossed, X } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { Badge } from "../components/common/Badge";
import { Button } from "../components/common/Button";
import { CardSkeleton, EmptyState } from "../components/common/EmptyState";
import { Modal } from "../components/common/Modal";
import { DishCard } from "../components/restaurant/DishCard";
import { useCart } from "../contexts/CartContext";
import { useToast } from "../contexts/ToastContext";
import { ApiError, apiRequest, buildQueryString } from "../lib/apiClient";
import { getDishImageSrc } from "../lib/dishImages";
import type { Dish, MenuResponse } from "../types/api";

const CUISINE_HERO_DISH: Record<string, string> = {
  "South Indian": "Masala Dosa",
  "North Indian": "Paneer Butter Masala",
  Chinese: "Veg Hakka Noodles",
  Biryani: "Hyderabadi Chicken Biryani",
  "Street Food": "Pani Puri",
  Healthy: "Quinoa Salad",
  Seafood: "Prawn Curry",
  Desserts: "Gulab Jamun",
};

export function RestaurantPage() {
  const { restaurantId = "" } = useParams();
  const { addItem, setDrawerOpen } = useCart();
  const { pushToast } = useToast();

  const [menu, setMenu] = useState<MenuResponse | null>(null);
  const [query, setQuery] = useState("");
  const [jainOnly, setJainOnly] = useState(false);
  const [includeUnsafe, setIncludeUnsafe] = useState(true);
  const [maxPrice, setMaxPrice] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [replacePromptDish, setReplacePromptDish] = useState<Dish | null>(null);

  const fetchMenu = useCallback(async () => {
    if (!restaurantId) return;
    setIsLoading(true);
    setError(null);
    try {
      const qs = buildQueryString({
        q: query.trim() || undefined,
        jain_only: jainOnly,
        include_unsafe: includeUnsafe,
        max_price: maxPrice ? Number(maxPrice) : undefined,
      });
      const res = await apiRequest<MenuResponse>(
        `/api/restaurants/${encodeURIComponent(restaurantId)}/menu${qs}`
      );
      setMenu(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load menu.");
    } finally {
      setIsLoading(false);
    }
  }, [restaurantId, query, jainOnly, includeUnsafe, maxPrice]);

  useEffect(() => {
    void fetchMenu();
  }, [fetchMenu]);

  const handleAdd = async (dish: Dish, replaceCart = false) => {
    setAddingDishId(dish.id);
    try {
      await addItem(dish.id, 1, replaceCart);
      setReplacePromptDish(null);
      pushToast("success", `Added ${dish.name} to cart.`);
      setDrawerOpen(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === "DIFFERENT_RESTAURANT") {
        setReplacePromptDish(dish);
      } else {
        pushToast("error", err instanceof ApiError ? err.message : "Could not add dish.");
      }
    } finally {
      setAddingDishId(null);
    }
  };

  if (error) {
    return (
      <div className="space-y-4">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:underline">
          <ArrowLeft className="h-4 w-4" />
          Back to Discover
        </Link>
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800 shadow-sm"
        >
          <span>{error}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void fetchMenu()}
            className="rounded-full border-rose-200 bg-white text-rose-700 hover:bg-rose-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Try again
          </Button>
        </div>
      </div>
    );
  }

  const bannerImg = menu
    ? getDishImageSrc(CUISINE_HERO_DISH[menu.restaurant.cuisine] || menu.restaurant.cuisine)
    : null;

  return (
    <div className="space-y-6">
      <Link
        to="/"
        className="inline-flex items-center gap-1.5 rounded-full text-sm font-semibold text-ink-600 transition hover:text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to restaurants
      </Link>

      {menu ? (
        <div className="overflow-hidden rounded-3xl border border-ink-200/80 bg-white shadow-sm shadow-ink/5">
          {bannerImg ? (
            <div className="relative h-40 w-full overflow-hidden bg-cream-200 sm:h-48">
              <img
                src={bannerImg}
                alt={`${menu.restaurant.name} — ${menu.restaurant.cuisine}`}
                className="h-full w-full object-cover"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-ink/80 via-ink/30 to-transparent"
              />
              <div className="absolute bottom-4 left-6 right-6 flex flex-wrap items-end justify-between gap-3 text-white">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                      {menu.restaurant.name}
                    </h1>
                    {menu.restaurant.is_open ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/95 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-sm">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-200" aria-hidden="true" />
                        Open
                      </span>
                    ) : (
                      <Badge variant="danger">Closed</Badge>
                    )}
                    {menu.restaurant.has_suspicious_text ? (
                      <Badge variant="warning">
                        <ShieldAlert className="h-3 w-3" />
                        Catalog info only
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs font-medium text-white/85 sm:text-sm">
                    {menu.restaurant.cuisine} • {menu.restaurant.city} • Hours:{" "}
                    {menu.restaurant.open_hours}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-sm font-extrabold text-emerald-700 shadow-md tabular-nums">
                    <Star className="h-4 w-4 fill-emerald-600 text-emerald-600" />
                    {menu.restaurant.rating.toFixed(1)}
                  </span>
                  {menu.restaurant.estimated_eta_mins ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-ink/75 px-3 py-1 text-sm font-semibold text-white backdrop-blur-sm tabular-nums">
                      <Clock className="h-4 w-4 text-magic" />
                      {menu.restaurant.estimated_eta_mins} min
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          <div className="p-5 sm:p-6">
            {!bannerImg ? (
              <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-2xl font-extrabold text-ink-900">{menu.restaurant.name}</h1>
                    {menu.restaurant.is_open ? (
                      <Badge variant="veg">Open</Badge>
                    ) : (
                      <Badge variant="danger">Closed</Badge>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-ink-600">
                    {menu.restaurant.cuisine} • {menu.restaurant.city} • Hours:{" "}
                    {menu.restaurant.open_hours}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 px-3 py-1.5 text-sm font-bold text-emerald-700 tabular-nums">
                    <Star className="h-4 w-4 fill-emerald-600 text-emerald-600" />
                    {menu.restaurant.rating.toFixed(1)}
                  </span>
                  {menu.restaurant.estimated_eta_mins ? (
                    <span className="inline-flex items-center gap-1 rounded-xl bg-ink-100 px-3 py-1.5 text-sm font-semibold text-ink-700 tabular-nums">
                      <Clock className="h-4 w-4" />
                      {menu.restaurant.estimated_eta_mins} min
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}

            <p className="max-w-2xl text-xs leading-relaxed text-ink-600">
              {menu.restaurant.description}
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-ink-100 pt-4">
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-ink-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search dishes..."
                  aria-label="Search dishes in menu"
                  className="w-full rounded-xl border border-ink-200 bg-cream/50 py-2 pl-9 pr-8 text-sm transition focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
                />
                {query ? (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Clear dish search"
                    className="absolute right-2 top-2 rounded-full p-0.5 text-ink-400 hover:bg-ink-100 hover:text-ink"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              <input
                type="number"
                min="1"
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                placeholder="Max ₹"
                aria-label="Maximum dish price in rupees"
                className="w-28 rounded-xl border border-ink-200 bg-cream/50 px-3 py-2 text-sm tabular-nums transition focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
              />
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink-700">
                <input
                  type="checkbox"
                  checked={jainOnly}
                  onChange={(e) => setJainOnly(e.target.checked)}
                  className="h-4 w-4 rounded border-ink-300 text-brand-500 focus:ring-brand-500"
                />
                Jain only
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink-700">
                <input
                  type="checkbox"
                  checked={includeUnsafe}
                  onChange={(e) => setIncludeUnsafe(e.target.checked)}
                  className="h-4 w-4 rounded border-ink-300 text-brand-500 focus:ring-brand-500"
                />
                Show blocked dishes with reasons
              </label>
            </div>
          </div>
        </div>
      ) : null}

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      ) : !menu || menu.dishes.length === 0 ? (
        <EmptyState
          icon={<UtensilsCrossed className="h-6 w-6" />}
          title="No matching dishes"
          description="Try clearing filters or toggling blocked dishes to inspect why items were filtered."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {menu.dishes.map((dish) => (
            <DishCard
              key={dish.id}
              dish={dish}
              isAdding={addingDishId === dish.id}
              onAdd={(d) => void handleAdd(d, false)}
            />
          ))}
        </div>
      )}

      <Modal
        open={replacePromptDish !== null}
        onClose={() => setReplacePromptDish(null)}
        title="Replace items in cart?"
      >
        <p className="text-sm text-ink-700">
          Your cart currently contains dishes from another restaurant. Replace your cart to add{" "}
          <strong>{replacePromptDish?.name}</strong>?
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setReplacePromptDish(null)}>
            Keep Existing Cart
          </Button>
          <Button
            onClick={() => {
              if (replacePromptDish) void handleAdd(replacePromptDish, true);
            }}
          >
            Replace Cart
          </Button>
        </div>
      </Modal>
    </div>
  );
}
