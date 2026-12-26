import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  Bot,
  Lock,
  MapPin,
  Mic,
  Search,
  ShieldCheck,
  Sparkles,
  UtensilsCrossed,
  Zap,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import registerHeroImg from "../assets/register-hero.jpg";
import { TwiggyGenieLogo } from "../components/common/TwiggyGenieLogo";
import { SUPPORTED_CITIES } from "../lib/constants";

const CATEGORIES = [
  "Biryani",
  "South Indian",
  "North Indian",
  "Chinese",
  "Jain Friendly",
  "Street Food",
  "Desserts",
  "Healthy Bowls",
];

const FEATURES = [
  {
    icon: ShieldCheck,
    title: "Allergen & Diet Guardrails",
    description:
      "Hard backend enforcement for veg, Jain, eggetarian, nonveg, and fail-closed allergen protection that no AI prompt can bypass.",
  },
  {
    icon: Bot,
    title: "Genuine MCP Server",
    description:
      "Connect external MCP clients like MCP Inspector or Cursor directly to /mcp over Streamable HTTP with all 8 mandatory tools.",
  },
  {
    icon: Lock,
    title: "Confirmation State Machine",
    description:
      "Single-use, expiring confirmation IDs bound to your cart snapshot, plus dual explicit confirmation for orders above ₹2,000.",
  },
  {
    icon: Mic,
    title: "Voice, English & Hinglish",
    description:
      "Order naturally in English, Hindi, or Hinglish using text or browser voice commands with expandable tool execution traces.",
  },
  {
    icon: UtensilsCrossed,
    title: "120 Restaurants • 3,000 Dishes",
    description:
      "Explore curated restaurants across Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, and Pune with real-time Haversine ETAs.",
  },
  {
    icon: Zap,
    title: "Live Order Tracking",
    description:
      "Interactive Leaflet map with simulated delivery progression, ETA countdown, SSE updates, and safe cancellation.",
  },
];

const SAMPLE_PROMPTS = [
  "Order something spicy under ₹300 that arrives in 30 minutes. I am vegetarian and allergic to peanuts.",
  "Mujhe ₹300 ke andar spicy veg food chahiye, peanuts nahi hona chahiye.",
  "Find me a light Jain lunch under ₹250.",
];

export function LandingPage() {
  const navigate = useNavigate();
  const [city, setCity] = useState<string>("Bengaluru");
  const [query, setQuery] = useState("");

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    navigate("/login", { state: { from: query.trim() ? `/?q=${encodeURIComponent(query.trim())}` : "/" } });
  };

  return (
    <div className="min-h-screen bg-cream text-ink-900">
      <header className="sticky top-0 z-20 border-b border-ink-200/70 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link to="/welcome" className="flex items-center gap-2.5">
            <TwiggyGenieLogo size="sm" />
            <span className="text-lg font-extrabold tracking-tight text-ink-900">
              Twiggy
            </span>
          </Link>

          <nav className="flex items-center gap-2.5">
            <Link
              to="/login"
              className="rounded-xl px-4 py-2 text-sm font-semibold text-ink-700 transition hover:bg-cream"
            >
              Sign In
            </Link>
            <Link
              to="/register"
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-500 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-600"
            >
              Get Started
              <ArrowRight className="h-4 w-4" />
            </Link>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero with Real Food Photography */}
        <section className="relative overflow-hidden bg-ink-900 text-white">
          <img
            src={registerHeroImg}
            alt="Gourmet Indian saffron biryani and crispy masala dosa"
            className="absolute inset-0 h-full w-full object-cover object-center opacity-40"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-ink-900/75 via-ink-900/65 to-ink-900/90"
          />

          <div className="relative z-10 mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
            <div className="mx-auto max-w-3xl text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-magic/40 bg-white/10 px-3.5 py-1 text-xs font-semibold text-magic backdrop-blur">
                <Sparkles className="h-3.5 w-3.5" />
                Powered by MCP • Gemini Tool Calling • FastAPI
              </span>
              <h1 className="mt-5 text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
                Order Food with <span className="text-brand-400">AI</span> That
                Actually Respects Your Safety Rules
              </h1>
              <p className="mt-4 text-base leading-relaxed text-ink-100 sm:text-lg">
                Natural-language ordering, voice commands, Hinglish support, and a
                remote Model Context Protocol server with unbypassable dietary,
                allergen, budget, and confirmation guardrails.
              </p>

              {/* Location & Food Search Bar */}
              <form
                onSubmit={handleSearch}
                className="mx-auto mt-8 flex max-w-2xl flex-col gap-2 rounded-2xl border border-white/20 bg-white p-2 text-ink-900 shadow-2xl sm:flex-row sm:items-center"
              >
                <div className="flex items-center gap-1.5 border-b border-ink-200 px-3 py-2 sm:border-b-0 sm:border-r">
                  <MapPin className="h-4 w-4 shrink-0 text-brand-500" />
                  <select
                    aria-label="Select city"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="bg-transparent text-sm font-semibold text-ink-900 focus:outline-none"
                  >
                    {SUPPORTED_CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="relative flex flex-1 items-center">
                  <Search className="pointer-events-none absolute left-3 h-4 w-4 text-ink-400" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={`Search biryani, dosa, or Jain meals in ${city}...`}
                    className="w-full bg-transparent py-2 pl-9 pr-3 text-sm text-ink-900 placeholder:text-ink-400 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-500 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-brand-600"
                >
                  Explore
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                {CATEGORIES.map((category) => (
                  <Link
                    key={category}
                    to="/register"
                    className="rounded-full border border-white/25 bg-white/10 px-3.5 py-1 text-xs font-medium text-white backdrop-blur transition hover:bg-brand-500 hover:border-brand-500"
                  >
                    {category}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Try Asking Genie */}
        <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className="mx-auto max-w-3xl rounded-2xl border border-ink-200 bg-white p-6 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wider text-ink-500">
              Try asking Twiggy
            </p>
            <div className="mt-3 grid gap-2.5">
              {SAMPLE_PROMPTS.map((prompt) => (
                <div
                  key={prompt}
                  className="flex items-start gap-2.5 rounded-xl border border-brand-100 bg-brand-50/50 px-4 py-2.5 text-sm text-ink-800"
                >
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
                  <span>&ldquo;{prompt}&rdquo;</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Features Grid */}
        <section className="border-t border-ink-200/70 bg-white py-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="text-center text-2xl font-extrabold text-ink-900 sm:text-3xl">
              Built for Real-World Reliability &amp; Hidden-Test Safety
            </h2>
            <p className="mx-auto mt-2 max-w-2xl text-center text-sm text-ink-600">
              Every safety rule executes in shared backend services — both the web
              chat agent and external MCP clients go through the exact same gate.
            </p>
            <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(({ icon: Icon, title, description }) => (
                <div
                  key={title}
                  className="rounded-2xl border border-ink-200 bg-cream/60 p-5 transition hover:border-brand-200 hover:shadow-sm"
                >
                  <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500 text-white">
                    <Icon className="h-5 w-5" />
                  </span>
                  <h3 className="mt-4 text-base font-bold text-ink-900">{title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-ink-600">
                    {description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-ink-200/70 bg-cream py-8 text-center text-xs text-ink-500">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 sm:flex-row sm:px-6">
          <p className="font-semibold text-ink-700">
            Twiggy — India AI Open Round 2 AI Engineer Build Challenge
          </p>
          <div className="flex gap-4">
            <Link to="/login" className="hover:text-brand-600">
              Sign In
            </Link>
            <Link to="/register" className="hover:text-brand-600">
              Register
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
