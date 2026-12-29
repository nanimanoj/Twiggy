import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Info,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  UtensilsCrossed,
  Wallet,
  X,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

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
  const navigate = useNavigate();
  const [city, setCity] = useState(user?.profile.city || "Bengaluru");
  const [dietChoice, setDietChoice] = useState<DietChoice>(() =>
    resolveDietChoice(user?.id, user?.profile.diet)
  );
  const [isUpdatingDiet, setIsUpdatingDiet] = useState(false);
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("twiggy_recent_searches");
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string").slice(0, 5) : [];
    } catch {
      return [];
    }
  });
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
  const searchWrapperRef = useRef<HTMLDivElement | null>(null);

  const topRestaurants = (data?.restaurants ?? [])
    .slice()
    .sort((a, b) => b.rating - a.rating)
    .slice(0, 8);

  const searchSuggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return { restaurants: [], categories: [] };
    const matchingRestaurants = (data?.restaurants ?? [])
      .filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          r.cuisine.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q)
      )
      .slice(0, 4);
    const matchingCategories = FOOD_CATEGORIES.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        (c.cuisine && c.cuisine.toLowerCase().includes(q)) ||
        (c.query && c.query.toLowerCase().includes(q))
    ).slice(0, 4);
    return { restaurants: matchingRestaurants, categories: matchingCategories };
  }, [query, data?.restaurants]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (searchWrapperRef.current && !searchWrapperRef.current.contains(event.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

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

  const recordRecentSearch = (term: string) => {
    const cleaned = term.trim();
    if (!cleaned) return;
    setRecentSearches((prev) => {
      const next = [cleaned, ...prev.filter((item) => item.toLowerCase() !== cleaned.toLowerCase())].slice(0, 5);
      try {
        localStorage.setItem("twiggy_recent_searches", JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setActiveCategory("");
    setSearchFocused(false);
    recordRecentSearch(query);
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
      {/* 1. Original Twiggy Genie Hero & Smart Search */}
      <section className="relative rounded-3xl border border-ink-200/70 bg-gradient-to-br from-white via-cream to-magic-soft/40 p-5 shadow-sm shadow-ink/5 sm:p-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 overflow-hidden rounded-full bg-brand-500/10 blur-3xl"
        />
        <div className="relative z-10 flex flex-col gap-5">
          {/* Top greeting + dietary selector */}
          <div className="flex flex-wrap items-end justify-between gap-4">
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
                  className="cursor-pointer rounded-full border border-brand-200 bg-brand-50/80 px-2.5 py-0.5 text-xs font-bold text-brand-700 transition hover:border-brand-300 focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
                >
                  {SUPPORTED_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <h1 className="mt-2 text-2xl font-extrabold leading-tight tracking-tight text-ink sm:text-4xl">
                What would you like to eat today?
              </h1>
              <p className="mt-1 text-sm text-ink-600">
                Fresh kitchens in {city}, filtered automatically to your dietary &amp; safety rules.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Choose dietary preference"
                className="inline-flex rounded-full border border-ink-200/90 bg-white p-1 shadow-sm"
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
                      className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1 ${
                        active
                          ? "bg-brand-500 text-white shadow-sm shadow-brand-500/25"
                          : "text-ink-600 hover:bg-cream hover:text-ink"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Premium full-width search bar with live suggestions */}
          <div ref={searchWrapperRef} className="relative">
            <form
              onSubmit={handleSearchSubmit}
              className="grid gap-2 rounded-2xl border border-ink-200/90 bg-white p-1.5 shadow-md shadow-ink/[0.04] transition-all focus-within:border-brand-400 focus-within:ring-4 focus-within:ring-brand-500/10 sm:grid-cols-12"
            >
              <div className="relative flex items-center sm:col-span-3">
                <MapPin className="pointer-events-none absolute left-3 h-4 w-4 text-brand-500" />
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  aria-label="Select delivery city"
                  className="w-full cursor-pointer rounded-xl bg-transparent py-2.5 pl-9 pr-3 text-sm font-bold text-ink focus-visible:bg-cream focus-visible:outline-none"
                >
                  {SUPPORTED_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="relative flex items-center sm:col-span-7 sm:border-l sm:border-ink-200/80 sm:pl-2">
                <Search className="pointer-events-none absolute left-3 h-4 w-4 text-ink-400" />
                <input
                  type="text"
                  value={query}
                  onFocus={() => setSearchFocused(true)}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setSearchFocused(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setSearchFocused(false);
                  }}
                  placeholder="Search for restaurants, biryani, dosa, paneer..."
                  aria-label="Search restaurants or dishes"
                  className="w-full rounded-xl bg-transparent py-2.5 pl-9 pr-8 text-sm font-medium text-ink placeholder:text-ink-400 focus:bg-cream/60 focus:outline-none"
                />
                {query ? (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setSearchFocused(false);
                    }}
                    aria-label="Clear search"
                    className="absolute right-2.5 rounded-full p-1 text-ink-400 transition hover:bg-ink-100 hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>

              <Button type="submit" size="md" className="rounded-xl shadow-sm shadow-brand-500/20 sm:col-span-2">
                Search
              </Button>
            </form>

            {searchFocused &&
            query.trim().length === 0 &&
            recentSearches.length > 0 ? (
              <div
                role="listbox"
                aria-label="Recent searches"
                className="absolute left-0 right-0 top-full z-20 mt-2 overflow-hidden rounded-2xl border border-ink-200/90 bg-white p-3 shadow-xl shadow-ink/10"
              >
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-ink-400">
                    Recent Searches
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setRecentSearches([]);
                      try {
                        localStorage.removeItem("twiggy_recent_searches");
                      } catch {
                        // Ignore storage errors
                      }
                    }}
                    className="text-[11px] font-semibold text-brand-600 hover:underline"
                  >
                    Clear
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {recentSearches.map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => {
                        setQuery(term);
                        setActiveCategory("");
                        setSearchFocused(false);
                        recordRecentSearch(term);
                        scrollToRestaurants();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-cream px-3 py-1 text-xs font-semibold text-ink transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
                    >
                      <Clock className="h-3 w-3 text-ink-400" />
                      {term}
                    </button>
                  ))}
                </div>
              </div>
            ) : searchFocused &&
            query.trim().length > 0 &&
            (searchSuggestions.restaurants.length > 0 ||
              searchSuggestions.categories.length > 0) ? (
              <div
                role="listbox"
                aria-label="Search suggestions"
                className="absolute left-0 right-0 top-full z-20 mt-2 overflow-hidden rounded-2xl border border-ink-200/90 bg-white p-2 shadow-xl shadow-ink/10"
              >
                {searchSuggestions.categories.length > 0 ? (
                  <div className="mb-1">
                    <p className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-ink-400">
                      Categories
                    </p>
                    <div className="flex flex-wrap gap-1.5 px-2 pb-1.5">
                      {searchSuggestions.categories.map((cat) => (
                        <button
                          key={cat.label}
                          type="button"
                          onClick={() => {
                            setSearchFocused(false);
                            handleCategoryClick(cat);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full border border-ink-200 bg-cream px-2.5 py-1 text-xs font-semibold text-ink transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
                        >
                          <img
                            src={cat.image}
                            alt=""
                            className="h-4 w-4 rounded-full object-cover"
                          />
                          {cat.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
                {searchSuggestions.restaurants.length > 0 ? (
                  <div>
                    <p className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-ink-400">
                      Restaurants in {city}
                    </p>
                    <ul className="space-y-0.5">
                      {searchSuggestions.restaurants.map((rest) => (
                        <li key={rest.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSearchFocused(false);
                              navigate(`/restaurants/${encodeURIComponent(rest.id)}`);
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-brand-50/70"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-bold text-ink">{rest.name}</p>
                              <p className="truncate text-[11px] text-ink-500">
                                {rest.cuisine} • {rest.city}
                              </p>
                            </div>
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 tabular-nums">
                              <Star className="h-2.5 w-2.5 fill-emerald-600 text-emerald-600" />
                              {rest.rating.toFixed(1)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Compact active guardrail notice + quick collection pills */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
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
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  maxEta === "30"
                    ? "border-brand-500 bg-brand-50 text-brand-700"
                    : "border-ink-200/90 bg-white text-ink-700 hover:border-brand-300 hover:bg-brand-50/40"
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
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  maxPrice === "250"
                    ? "border-brand-500 bg-brand-50 text-brand-700"
                    : "border-ink-200/90 bg-white text-ink-700 hover:border-brand-300 hover:bg-brand-50/40"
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
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  cuisine === "Biryani"
                    ? "border-brand-500 bg-brand-50 text-brand-700"
                    : "border-ink-200/90 bg-white text-ink-700 hover:border-brand-300 hover:bg-brand-50/40"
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
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  cuisine === "South Indian"
                    ? "border-brand-500 bg-brand-50 text-brand-700"
                    : "border-ink-200/90 bg-white text-ink-700 hover:border-brand-300 hover:bg-brand-50/40"
                }`}
              >
                <Star className="h-3.5 w-3.5 text-amber-500" />
                South Indian
              </button>
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/70 bg-emerald-50/70 px-3 py-1 font-semibold text-emerald-800">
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
              className="flex h-9 w-9 items-center justify-center rounded-full border border-ink-200 bg-white text-ink shadow-sm transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollCarousel(foodCarouselRef, 1)}
              aria-label="Scroll food categories right"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-ink-200 bg-white text-ink shadow-sm transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div
          ref={foodCarouselRef}
          className="no-scrollbar flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-smooth px-0.5 pb-2 pt-1"
        >
          {FOOD_CATEGORIES.map((cat) => {
            const isActive = activeCategory === cat.label;
            return (
              <button
                key={cat.label}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleCategoryClick(cat)}
                className="group flex w-28 shrink-0 snap-start flex-col items-center gap-2.5 rounded-2xl p-1 text-center transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 sm:w-32"
              >
                <div
                  className={`relative aspect-square h-24 w-24 overflow-hidden rounded-full border-2 bg-cream-200 shadow-sm transition-all duration-300 group-hover:-translate-y-1 group-hover:shadow-md sm:h-28 sm:w-28 ${
                    isActive
                      ? "border-brand-500 ring-4 ring-brand-500/20"
                      : "border-white group-hover:border-brand-300"
                  }`}
                >
                  <img
                    src={cat.image}
                    alt={cat.label}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-110"
                  />
                </div>
                <span
                  className={`text-xs font-bold leading-tight transition-colors ${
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

      {/* 3b. Top restaurant chains in <city> Horizontal Row */}
      {isLoading && !data ? (
        <section aria-hidden="true" className="space-y-4 border-t border-ink-200/80 pt-8">
          <div className="space-y-1.5">
            <div className="tg-shimmer h-6 w-64 rounded-full bg-ink-200/70" />
            <div className="tg-shimmer h-3 w-52 rounded-full bg-ink-100" />
          </div>
          <div className="no-scrollbar flex gap-5 overflow-x-auto pb-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="w-[272px] shrink-0 sm:w-[292px]">
                <CardSkeleton />
              </div>
            ))}
          </div>
        </section>
      ) : topRestaurants.length > 0 ? (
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
          <div
            role="alert"
            className="flex flex-col items-center justify-between gap-4 rounded-3xl border border-rose-200 bg-rose-50/90 p-6 text-center shadow-sm sm:flex-row sm:text-left"
          >
            <div className="flex flex-col items-center gap-3 sm:flex-row">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white text-rose-600 shadow-sm">
                <AlertCircle className="h-5 w-5" />
              </span>
              <div>
                <p className="text-sm font-bold text-rose-900">
                  Couldn&apos;t load restaurants right now
                </p>
                <p className="mt-0.5 text-xs text-rose-700">{error}</p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void fetchRestaurants()}
              className="shrink-0 rounded-full border-rose-200 bg-white text-rose-700 hover:bg-rose-100"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Try again
            </Button>
          </div>
        ) : isLoading ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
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
