import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Info,
  MapPin,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  UtensilsCrossed,
  Wallet,
} from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "../components/common/Button";
import { CardSkeleton, EmptyState } from "../components/common/EmptyState";
import { TwiggyGenieLogo } from "../components/common/TwiggyGenieLogo";
import { RestaurantCard } from "../components/restaurant/RestaurantCard";
import { useAuth } from "../contexts/AuthContext";
import { useCart } from "../contexts/CartContext";
import { useToast } from "../contexts/ToastContext";
import { ApiError, apiRequest, buildQueryString } from "../lib/apiClient";
import {
  DIET_CHOICES,
  getDietStorageKey,
  resolveDietChoice,
  SUPPORTED_CITIES,
  SUPPORTED_CUISINES,
  type DietChoice,
} from "../lib/constants";
import { formatPaiseToINR } from "../lib/format";
import type { RestaurantSearchResponse } from "../types/api";

interface FoodCategory {
  label: string;
  image: string;
  cuisine?: string;
  query?: string;
}

const FOOD_CATEGORIES: FoodCategory[] = [
  { label: "Biryani", image: "/images/dishes/hyderabadi-chicken-biryani.jpg", cuisine: "Biryani" },
  { label: "Masala Dosa", image: "/images/dishes/masala-dosa.jpg", cuisine: "South Indian" },
  { label: "Paneer", image: "/images/dishes/paneer-butter-masala.jpg", cuisine: "North Indian" },
  { label: "Chole Bhature", image: "/images/dishes/chole-bhature.jpg", query: "Chole Bhature" },
  { label: "Noodles", image: "/images/dishes/veg-hakka-noodles.jpg", cuisine: "Chinese" },
  { label: "Pani Puri", image: "/images/dishes/pani-puri.jpg", cuisine: "Street Food" },
  { label: "Seafood", image: "/images/dishes/prawn-curry.jpg", cuisine: "Seafood" },
  { label: "Healthy Bowls", image: "/images/dishes/quinoa-salad.jpg", cuisine: "Healthy" },
  { label: "Desserts", image: "/images/dishes/gulab-jamun.jpg", cuisine: "Desserts" },
  { label: "Parathas", image: "/images/dishes/aloo-paratha.jpg", query: "Aloo Paratha" },
  { label: "Fried Rice", image: "/images/dishes/schezwan-fried-rice.jpg", query: "Fried Rice" },
  { label: "Pav Bhaji", image: "/images/dishes/pav-bhaji.jpg", query: "Pav Bhaji" },
];

export function DiscoverPage() {
  const { user, updateProfile } = useAuth();
  const { refreshCart } = useCart();
  const { pushToast } = useToast();
  const [city, setCity] = useState(user?.profile.city || "Bengaluru");
  const [dietChoice, setDietChoice] = useState<DietChoice>(() =>
    resolveDietChoice(user?.id, user?.profile.diet)
  );
  const [isUpdatingDiet, setIsUpdatingDiet] = useState(false);
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [maxEta, setMaxEta] = useState("");
  const [openOnly, setOpenOnly] = useState(true);
  const [activeCategory, setActiveCategory] = useState<string>("");
  const [data, setData] = useState<RestaurantSearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const foodCarouselRef = useRef<HTMLDivElement | null>(null);
  const topChainsRef = useRef<HTMLDivElement | null>(null);
  const restaurantsSectionRef = useRef<HTMLElement | null>(null);

  const topRestaurants = (data?.restaurants ?? [])
    .slice()
    .sort((a, b) => b.rating - a.rating)
    .slice(0, 8);

  useEffect(() => {
    if (user?.profile.city) {
      setCity(user.profile.city);
    }
  }, [user?.profile.city]);

  useEffect(() => {
    setDietChoice(resolveDietChoice(user?.id, user?.profile.diet));
  }, [user?.id, user?.profile.diet]);

  const handleDietChange = async (choice: DietChoice) => {
    if (!user || isUpdatingDiet) return;
    const option = DIET_CHOICES.find((item) => item.value === choice);
    if (!option) return;

    setDietChoice(choice);
    localStorage.setItem(getDietStorageKey(user.id), choice);

    if (user.profile.diet !== option.backendDiet) {
      setIsUpdatingDiet(true);
      try {
        await updateProfile({ diet: option.backendDiet });
        await refreshCart();
        pushToast("success", `Diet preference set to ${option.label}.`);
      } catch (err) {
        pushToast("error", err instanceof ApiError ? err.message : "Could not update diet.");
      } finally {
        setIsUpdatingDiet(false);
      }
    } else {
      pushToast("success", `Diet preference set to ${option.label}.`);
    }
  };

  const fetchRestaurants = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const qs = buildQueryString({
        city,
        cuisine: cuisine || undefined,
        q: query.trim() || undefined,
        max_price: maxPrice ? Number(maxPrice) : undefined,
        max_eta_mins: maxEta ? Number(maxEta) : undefined,
        open_only: openOnly,
        limit: 24,
      });
      const res = await apiRequest<RestaurantSearchResponse>(`/api/restaurants${qs}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load restaurants.");
    } finally {
      setIsLoading(false);
    }
  }, [city, cuisine, query, maxPrice, maxEta, openOnly]);

  useEffect(() => {
    void fetchRestaurants();
  }, [fetchRestaurants]);

  const scrollToRestaurants = () => {
    restaurantsSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const scrollCarousel = (ref: React.RefObject<HTMLDivElement | null>, dir: -1 | 1) => {
    ref.current?.scrollBy({ left: dir * 320, behavior: "smooth" });
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setActiveCategory("");
    void fetchRestaurants();
    scrollToRestaurants();
  };

  const handleCategoryClick = (cat: FoodCategory) => {
    if (activeCategory === cat.label) {
      setActiveCategory("");
      setCuisine("");
      setQuery("");
      return;
    }
    setActiveCategory(cat.label);
    setCuisine(cat.cuisine || "");
    setQuery(cat.query || "");
    scrollToRestaurants();
  };

  const handleResetFilters = () => {
    setActiveCategory("");
    setCuisine("");
    setQuery("");
    setMaxPrice("");
    setMaxEta("");
    setOpenOnly(true);
  };

  return (
    <div className="space-y-10">
      {/* 1. Authentic Food-First Header (Clean Swiggy / Zomato Style) */}
      <section className="border-b border-ink-200/80 pb-6">
        <div className="flex flex-col gap-5">
          {/* Top greeting + active safety pills */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-600">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <label htmlFor="discover-city-select" className="sr-only">
                  Select delivery city
                </label>
                <select
                  id="discover-city-select"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="cursor-pointer rounded-full border border-brand-200 bg-brand-50/70 px-2.5 py-0.5 text-xs font-bold text-brand-700 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
                >
                  {SUPPORTED_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
                What would you like to eat today?
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Choose dietary preference"
                className="inline-flex rounded-full border border-ink-200 bg-white p-0.5 shadow-sm"
              >
                {DIET_CHOICES.map((opt) => {
                  const active = dietChoice === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={isUpdatingDiet}
                      aria-pressed={active}
                      onClick={() => void handleDietChange(opt.value)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                        active
                          ? "bg-brand-500 text-white"
                          : "text-ink-600 hover:text-ink"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <Link to="/chat">
                <Button variant="secondary" size="sm" className="rounded-full border-brand-200 text-brand-700 hover:bg-brand-50">
                  <Sparkles className="h-3.5 w-3.5 text-brand-500" />
                  Ask Genie
                </Button>
              </Link>
            </div>
          </div>

          {/* Authentic full-width search bar */}
          <form
            onSubmit={handleSearchSubmit}
            className="grid gap-2 rounded-2xl border border-ink-200 bg-white p-1.5 shadow-sm sm:grid-cols-12"
          >
            <div className="relative flex items-center sm:col-span-3">
              <MapPin className="pointer-events-none absolute left-3 h-4 w-4 text-brand-500" />
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                aria-label="Select delivery city"
                className="w-full rounded-xl bg-transparent py-2.5 pl-9 pr-3 text-sm font-bold text-ink focus:bg-cream focus:outline-none"
              >
                {SUPPORTED_CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="relative flex items-center sm:col-span-7 sm:border-l sm:border-ink-200 sm:pl-2">
              <Search className="pointer-events-none absolute left-3 h-4 w-4 text-ink-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search for restaurants, biryani, dosa, paneer..."
                className="w-full rounded-xl bg-transparent py-2.5 pl-9 pr-3 text-sm font-medium text-ink placeholder:text-ink-400 focus:bg-cream focus:outline-none"
              />
            </div>

            <Button type="submit" size="md" className="rounded-xl sm:col-span-2">
              Search
            </Button>
          </form>

          {/* Compact active guardrail notice + quick collection pills */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setActiveCategory("");
                  setCuisine("");
                  setQuery("");
                  setMaxEta("30");
                  setMaxPrice("");
                  setOpenOnly(true);
                  scrollToRestaurants();
                }}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 font-semibold transition ${
                  maxEta === "30"
                    ? "border-brand-500 bg-brand-50 text-brand-700"
                    : "border-ink-200 bg-white text-ink-700 hover:border-brand-300"
                }`}
              >
                <Clock className="h-3.5 w-3.5 text-emerald-600" />
                Under 30 mins
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveCategory("");
                  setCuisine("");
                  setQuery("");
                  setMaxPrice("250");
                  setMaxEta("");
                  setOpenOnly(true);
                  scrollToRestaurants();
                }}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 font-semibold transition ${
                  maxPrice === "250"
                    ? "border-brand-500 bg-brand-50 text-brand-700"
                    : "border-ink-200 bg-white text-ink-700 hover:border-brand-300"
                }`}
              >
                <Wallet className="h-3.5 w-3.5 text-brand-600" />
                Under ₹250
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveCategory("");
                  setCuisine("Biryani");
                  setQuery("");
                  setMaxPrice("");
                  setMaxEta("");
                  setOpenOnly(true);
                  scrollToRestaurants();
                }}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 font-semibold transition ${
                  cuisine === "Biryani"
                    ? "border-brand-500 bg-brand-50 text-brand-700"
                    : "border-ink-200 bg-white text-ink-700 hover:border-brand-300"
                }`}
              >
                <Flame className="h-3.5 w-3.5 text-orange-500" />
                Biryani
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveCategory("");
                  setCuisine("South Indian");
                  setQuery("");
                  setMaxPrice("");
                  setMaxEta("");
                  setOpenOnly(true);
                  scrollToRestaurants();
                }}
                className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 font-semibold transition ${
                  cuisine === "South Indian"
                    ? "border-brand-500 bg-brand-50 text-brand-700"
                    : "border-ink-200 bg-white text-ink-700 hover:border-brand-300"
                }`}
              >
                <Star className="h-3.5 w-3.5 text-amber-500" />
                South Indian
              </button>
            </div>

            <span className="inline-flex items-center gap-1.5 text-ink-500">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              <span>
                {user?.profile.allergens.length
                  ? `Blocking: ${user.profile.allergens.join(", ")}`
                  : "Allergen guardrails active"}
                {user?.profile.budget_paise
                  ? ` • Budget ${formatPaiseToINR(user.profile.budget_paise)}`
                  : ""}
              </span>
            </span>
          </div>
        </div>
      </section>

      {/* 3. Swiggy / Zomato "What's on your mind?" Circular Food Strip */}
      <section aria-label="What's on your mind?" className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
              What&apos;s on your mind?
            </h2>
            <p className="text-xs text-ink-500">
              Tap a dish or cuisine to filter live restaurants in {city}.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => scrollCarousel(foodCarouselRef, -1)}
              aria-label="Scroll food categories left"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-ink-200 bg-ink-100/80 text-ink transition hover:border-brand-400 hover:bg-white hover:text-brand-600"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollCarousel(foodCarouselRef, 1)}
              aria-label="Scroll food categories right"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-ink-200 bg-ink-100/80 text-ink transition hover:border-brand-400 hover:bg-white hover:text-brand-600"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div
          ref={foodCarouselRef}
          className="no-scrollbar flex gap-4 overflow-x-auto scroll-smooth pb-2"
        >
          {FOOD_CATEGORIES.map((cat) => {
            const isActive = activeCategory === cat.label;
            return (
              <button
                key={cat.label}
                type="button"
                onClick={() => handleCategoryClick(cat)}
                className="group flex w-28 shrink-0 flex-col items-center gap-2 text-center focus:outline-none sm:w-32"
              >
                <div
                  className={`relative h-24 w-24 overflow-hidden rounded-full border-2 shadow-sm transition-all duration-300 group-hover:-translate-y-1 group-hover:shadow-md sm:h-28 sm:w-28 ${
                    isActive
                      ? "border-brand-500 ring-4 ring-brand-500/20"
                      : "border-white group-hover:border-brand-300"
                  }`}
                >
                  <img
                    src={cat.image}
                    alt={cat.label}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
                  />
                </div>
                <span
                  className={`text-xs font-bold leading-tight ${
                    isActive ? "text-brand-600" : "text-ink group-hover:text-brand-600"
                  }`}
                >
                  {cat.label}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3b. Iconic Swiggy / Zomato "Top restaurant chains in <city>" Horizontal Row */}
      {topRestaurants.length > 0 ? (
        <section
          aria-label={`Top restaurant chains in ${city}`}
          className="space-y-4 border-t border-ink-200/80 pt-8"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
                Top restaurant chains in {city}
              </h2>
              <p className="text-xs text-ink-500">
                Highest-rated kitchens matching your preferences.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => scrollCarousel(topChainsRef, -1)}
                aria-label="Scroll top restaurants left"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-ink-200 bg-ink-100/80 text-ink transition hover:border-brand-400 hover:bg-white hover:text-brand-600"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => scrollCarousel(topChainsRef, 1)}
                aria-label="Scroll top restaurants right"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-ink-200 bg-ink-100/80 text-ink transition hover:border-brand-400 hover:bg-white hover:text-brand-600"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div
            ref={topChainsRef}
            className="no-scrollbar flex gap-5 overflow-x-auto scroll-smooth pb-2"
          >
            {topRestaurants.map((rest) => (
              <div key={rest.id} className="w-[272px] shrink-0 sm:w-[292px]">
                <RestaurantCard restaurant={rest} />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* 4. Discover Restaurants Section (Swiggy / Zomato Full Grid) */}
      <section
        ref={restaurantsSectionRef}
        className="scroll-mt-20 space-y-5 border-t border-ink-200/80 pt-8"
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl">
              Restaurants with online food delivery in{" "}
              <span className="text-brand-600">{city}</span>
            </h2>
            <p className="text-xs text-ink-500">
              {data
                ? `Showing ${data.restaurants.length} of ${data.total} restaurants matching your guardrails`
                : "Loading verified kitchens..."}
            </p>
          </div>

          {cuisine || query || maxPrice || maxEta || !openOnly ? (
            <Button variant="ghost" size="sm" onClick={handleResetFilters}>
              Reset Filters
            </Button>
          ) : null}
        </div>

        {/* Compact Filter Bar */}
        <div className="rounded-2xl border border-ink-200/80 bg-white p-3.5 shadow-sm shadow-ink/5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveCategory("");
                setCuisine("");
              }}
              className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                cuisine === ""
                  ? "border-brand-500 bg-brand-500 text-white shadow-sm shadow-brand-500/20"
                  : "border-ink-200 bg-cream/60 text-ink-700 hover:border-brand-300 hover:bg-brand-50"
              }`}
            >
              All Cuisines
            </button>
            {SUPPORTED_CUISINES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setActiveCategory("");
                  setCuisine(c);
                }}
                className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                  cuisine === c
                    ? "border-brand-500 bg-brand-500 text-white shadow-sm shadow-brand-500/20"
                    : "border-ink-200 bg-cream/60 text-ink-700 hover:border-brand-300 hover:bg-brand-50"
                }`}
              >
                {c}
              </button>
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                min="1"
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                placeholder="Max ₹"
                aria-label="Max dish price in rupees"
                className="w-28 rounded-xl border border-ink-200 bg-cream/60 px-3 py-1.5 text-xs font-medium tabular-nums focus:border-brand-500 focus:bg-white focus:outline-none"
              />
              <input
                type="number"
                min="5"
                max="180"
                value={maxEta}
                onChange={(e) => setMaxEta(e.target.value)}
                placeholder="Max ETA (m)"
                aria-label="Max ETA in minutes"
                className="w-32 rounded-xl border border-ink-200 bg-cream/60 px-3 py-1.5 text-xs font-medium tabular-nums focus:border-brand-500 focus:bg-white focus:outline-none"
              />
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink-700">
              <input
                type="checkbox"
                checked={openOnly}
                onChange={(e) => setOpenOnly(e.target.checked)}
                className="h-4 w-4 rounded border-ink-300 text-brand-500 focus:ring-brand-500"
              />
              Open restaurants only
            </label>
          </div>
        </div>

        {error ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            {error}
          </div>
        ) : isLoading ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : !data || data.restaurants.length === 0 ? (
          <EmptyState
            icon={<UtensilsCrossed className="h-6 w-6" />}
            title="No matching restaurants found"
            description="Try broadening your cuisine, price, or ETA filters, or switch cities."
            action={
              <Button variant="secondary" onClick={handleResetFilters}>
                Clear Filters
              </Button>
            }
          />
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {data.restaurants.map((rest) => (
              <RestaurantCard key={rest.id} restaurant={rest} />
            ))}
          </div>
        )}
      </section>

      {/* 6. Promotional Banner for Twiggy Genie AI */}
      <section className="relative overflow-hidden rounded-[2rem] bg-ink px-6 py-10 text-white shadow-xl shadow-ink/15 sm:px-10">
        <div
          aria-hidden="true"
          className="absolute -right-20 -top-20 h-64 w-64 rounded-full bg-brand-500/25 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="absolute -bottom-24 left-10 h-64 w-64 rounded-full bg-magic/20 blur-3xl"
        />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-6">
          <div className="max-w-xl space-y-3">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-magic/40 bg-magic/15 px-3 py-1 text-xs font-bold text-magic">
              <Sparkles className="h-3.5 w-3.5" />
              Powered by MCP + Safety Guardrails
            </span>
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Tell Genie what you&apos;re craving. It handles the safety checks.
            </h2>
            <p className="text-sm leading-relaxed text-ink-200">
              Ask in plain English for Jain thalis, high-protein bowls, or dinner under ₹500.
              Twiggy blocks allergens fail-closed and never places an order without your
              explicit confirmation.
            </p>
          </div>
          <Link to="/chat">
            <Button
              size="lg"
              className="rounded-full bg-magic text-ink shadow-lg hover:bg-magic/90"
            >
              <Sparkles className="h-4 w-4" />
              Try Ask to Genie
            </Button>
          </Link>
        </div>
      </section>

      {/* 7. Popular Cities Section */}
      <section aria-label="Cities with Twiggy delivery" className="space-y-4">
        <div>
          <h2 className="text-xl font-extrabold text-ink sm:text-2xl">
            Cities with food delivery
          </h2>
          <p className="text-xs text-ink-500">
            Switch your browsing city to explore live restaurants across India.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
          {SUPPORTED_CITIES.map((c) => {
            const selected = city === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setCity(c);
                  setActiveCategory("");
                  scrollToRestaurants();
                }}
                className={`flex items-center justify-center gap-1.5 rounded-2xl border px-4 py-3.5 text-sm font-bold transition hover:-translate-y-0.5 hover:shadow-md ${
                  selected
                    ? "border-brand-500 bg-brand-50 text-brand-700"
                    : "border-ink-200/80 bg-white text-ink hover:border-brand-300"
                }`}
              >
                <MapPin className="h-3.5 w-3.5 text-brand-500" />
                {c}
              </button>
            );
          })}
        </div>
      </section>

      {/* 8. Professional Twiggy Genie Footer */}
      <footer className="rounded-t-3xl border border-b-0 border-ink-200/80 bg-white px-6 py-10 sm:px-10">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-3">
            <Link to="/" className="inline-flex items-center gap-2.5 text-lg font-extrabold text-ink">
              <TwiggyGenieLogo size="sm" />
              <span>
                Twiggy
              </span>
            </Link>
            <p className="text-xs leading-relaxed text-ink-600">
              Your cravings. Your rules. Your Genie. AI-assisted food ordering built with
              strict dietary, allergen, budget, and confirmation guardrails.
            </p>
          </div>

          <div className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-ink">Explore</h3>
            <ul className="space-y-1.5 text-xs font-medium text-ink-600">
              <li>
                <Link to="/" className="hover:text-brand-600">
                  Discover Restaurants
                </Link>
              </li>
              <li>
                <Link to="/chat" className="hover:text-brand-600">
                  Genie AI Assistant
                </Link>
              </li>
              <li>
                <Link to="/orders" className="hover:text-brand-600">
                  Order History &amp; Tracking
                </Link>
              </li>
              <li>
                <Link to="/profile" className="hover:text-brand-600">
                  Dietary &amp; Allergen Profile
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-ink">Safety First</h3>
            <ul className="space-y-1.5 text-xs text-ink-600">
              <li>Fail-closed allergen filtering</li>
              <li>Strict Veg, Jain &amp; Egg enforcement</li>
              <li>Hard integer-paise budget checks</li>
              <li>Explicit &amp; high-value confirmation gates</li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-ink">Available In</h3>
            <p className="text-xs leading-relaxed text-ink-600">
              {SUPPORTED_CITIES.join(" • ")}
            </p>
            <p className="text-[11px] text-ink-400">
              Grocery &amp; Dineout are currently preview-only (coming soon).
            </p>
          </div>
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-ink-100 pt-5 text-[11px] text-ink-500">
          <span>&copy; {new Date().getFullYear()} Twiggy. Original brand identity.</span>
          <span className="inline-flex items-center gap-1.5">
            Powered by FastAPI, React, PostgreSQL &amp; MCP
            {data?.data_trust_notice ? (
              <span
                title={data.data_trust_notice}
                aria-label="Security information"
                className="inline-flex cursor-help items-center text-ink-400 hover:text-ink-600"
              >
                <Info className="h-3.5 w-3.5" />
              </span>
            ) : null}
          </span>
        </div>
      </footer>
    </div>
  );
}
