import { useState } from "react";
import {
  ChevronDown,
  Compass,
  LocateFixed,
  LogOut,
  MapPin,
  ReceiptText,
  ShoppingBag,
  Sparkles,
  UserCircle2,
  X,
} from "lucide-react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../../contexts/AuthContext";
import { useCart } from "../../contexts/CartContext";
import { useToast } from "../../contexts/ToastContext";
import { ApiError } from "../../lib/apiClient";
import { CartDrawer } from "../cart/CartDrawer";
import { DeliveryAddressMapPicker } from "../cart/DeliveryAddressMapPicker";
import { GenieChatbotWidget } from "../chat/GenieChatbotWidget";
import { TwiggyGenieLogo } from "../common/TwiggyGenieLogo";

export function AppShell() {
  const { user, logout, updateProfile } = useAuth();
  const { cart, setDrawerOpen } = useCart();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [genieOpen, setGenieOpen] = useState(false);
  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [locationMode, setLocationMode] = useState<"prompt" | "gps" | "manual">("prompt");

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 lg:px-4 ${
      isActive
        ? "bg-brand-500 text-white shadow-sm shadow-brand-500/30"
        : "text-ink-600 hover:bg-brand-50 hover:text-brand-700"
    }`;

  const mobileTabClass = ({ isActive }: { isActive: boolean }) =>
    `relative flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 ${
      isActive ? "text-brand-600" : "text-ink-500 hover:text-ink-800"
    }`;

  return (
    <div className="min-h-screen bg-cream pb-20 md:pb-0">
      <header className="sticky top-0 z-30 border-b border-ink-200/75 bg-white/90 shadow-sm shadow-ink/[0.03] backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 shrink-0 items-center gap-2.5 lg:gap-4">
            <Link
              to="/"
              className="group flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-xl text-lg font-extrabold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
            >
              <TwiggyGenieLogo size="sm" />
              <span className="tracking-tight transition-colors group-hover:text-brand-600">
                Twiggy
              </span>
            </Link>

            {user ? (
              <button
                type="button"
                onClick={() => {
                  setLocationMode("prompt");
                  setLocationModalOpen(true);
                }}
                className="inline-flex max-w-[170px] items-center gap-1.5 whitespace-nowrap rounded-full border border-emerald-200/90 bg-emerald-50/85 px-3 py-1.5 text-xs font-bold text-emerald-800 shadow-sm transition hover:border-emerald-300 hover:bg-emerald-100/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 sm:max-w-[230px]"
                aria-label="Select delivery location"
              >
                {user.profile.delivery_address ? (
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <LocateFixed className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                )}
                <span className="hidden text-[10px] font-semibold uppercase tracking-wide text-emerald-700/80 lg:inline">
                  To:
                </span>
                <span className="truncate">
                  {user.profile.delivery_address
                    ? user.profile.delivery_address
                    : "Select location"}
                </span>
                <ChevronDown className="h-3 w-3 shrink-0 text-emerald-600" />
              </button>
            ) : null}
          </div>

          <nav className="hidden items-center gap-1 md:flex lg:gap-1.5" aria-label="Main navigation">
            <NavLink to="/" end className={navLinkClass}>
              <Compass className="h-4 w-4" />
              Discover
            </NavLink>
            {location.pathname !== "/chat" ? (
              <button
                type="button"
                onClick={() => setGenieOpen((prev) => !prev)}
                className={`group inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 lg:px-4 ${
                  genieOpen
                    ? "bg-gradient-to-r from-brand-500 to-amber-500 text-white shadow-md shadow-brand-500/30 ring-2 ring-amber-300/60"
                    : "text-ink-600 hover:bg-brand-50 hover:text-brand-700"
                }`}
                aria-label="Ask Genie"
                aria-expanded={genieOpen}
                title="Ask Genie"
              >
                <Sparkles
                  className={`h-4 w-4 transition-transform duration-300 group-hover:rotate-12 group-hover:scale-110 ${
                    genieOpen ? "tg-genie-icon-pop text-amber-100" : "text-brand-500"
                  }`}
                />
                <span>Genie</span>
              </button>
            ) : (
              <NavLink to="/chat" className={navLinkClass}>
                <Sparkles className="h-4 w-4" />
                Genie
              </NavLink>
            )}
            <NavLink to="/orders" className={navLinkClass}>
              <ReceiptText className="h-4 w-4" />
              Orders
            </NavLink>
            <NavLink to="/profile" className={navLinkClass}>
              <UserCircle2 className="h-4 w-4" />
              Profile
            </NavLink>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="relative inline-flex items-center gap-2 rounded-full border border-magic-border/80 bg-magic-soft px-3.5 py-2 text-sm font-semibold text-ink-900 shadow-sm transition hover:border-brand-300 hover:bg-brand-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
              aria-label="Open cart"
            >
              <ShoppingBag className="h-4 w-4 text-brand-600" />
              <span className="hidden sm:inline">Cart</span>
              {cart && cart.item_count > 0 ? (
                <span className="rounded-full bg-brand-500 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white tabular-nums shadow-sm">
                  {cart.item_count}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="hidden items-center gap-1.5 rounded-full p-2 text-sm font-medium text-ink-500 transition hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 md:inline-flex"
              aria-label="Log out"
              title="Log out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main key={location.pathname} className="tg-page-fade mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>

      <nav
        className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-5 border-t border-ink-200/80 bg-white/95 shadow-[0_-4px_20px_rgba(37,33,31,0.06)] backdrop-blur-md md:hidden"
        aria-label="Mobile navigation"
      >
        <NavLink to="/" end className={mobileTabClass}>
          <Compass className="h-5 w-5" />
          Discover
        </NavLink>
        {location.pathname !== "/chat" ? (
          <button
            type="button"
            onClick={() => setGenieOpen((prev) => !prev)}
            aria-label="Ask Genie"
            aria-expanded={genieOpen}
            className={`relative flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 ${
              genieOpen ? "text-brand-600" : "text-ink-500 hover:text-brand-600"
            }`}
          >
            <Sparkles className={`h-5 w-5 ${genieOpen ? "tg-genie-icon-pop text-brand-500" : ""}`} />
            Genie
          </button>
        ) : (
          <NavLink to="/chat" className={mobileTabClass}>
            <Sparkles className="h-5 w-5" />
            Genie
          </NavLink>
        )}
        <NavLink to="/cart" className={mobileTabClass}>
          <div className="relative">
            <ShoppingBag className="h-5 w-5" />
            {cart && cart.item_count > 0 ? (
              <span className="absolute -right-2 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-500 px-1 text-[9px] font-bold text-white tabular-nums">
                {cart.item_count}
              </span>
            ) : null}
          </div>
          Cart
        </NavLink>
        <NavLink to="/orders" className={mobileTabClass}>
          <ReceiptText className="h-5 w-5" />
          Orders
        </NavLink>
        <NavLink to="/profile" className={mobileTabClass}>
          <UserCircle2 className="h-5 w-5" />
          Profile
        </NavLink>
      </nav>

      <CartDrawer />
      <GenieChatbotWidget open={genieOpen} onOpenChange={setGenieOpen} />

      {locationModalOpen && user ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Delivery Location"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
          onClick={() => setLocationModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
                  <MapPin className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">Delivery Location</h2>
                  <p className="mt-0.5 text-sm font-medium text-slate-700">
                    Enable location to find restaurants delivering near you.
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    We use your confirmed delivery location to calculate accurate distance and
                    delivery ETAs.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLocationModalOpen(false)}
                aria-label="Close location selector"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {user.profile.delivery_address ? (
              <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
                <span className="font-bold">Confirmed:</span> {user.profile.delivery_address}
              </div>
            ) : null}

            {locationMode === "prompt" ? (
              <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
                <button
                  type="button"
                  onClick={() => setLocationMode("gps")}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700"
                >
                  <LocateFixed className="h-4 w-4" />
                  Use my current location
                </button>
                <button
                  type="button"
                  onClick={() => setLocationMode("manual")}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-800 transition hover:bg-slate-50"
                >
                  <MapPin className="h-4 w-4 text-slate-500" />
                  Enter location manually
                </button>
              </div>
            ) : (
              <DeliveryAddressMapPicker
                city={user.profile.city}
                autoDetect={locationMode === "gps"}
                onSelectAddress={async ({ address }) => {
                  const low = address.toLowerCase();
                  const detectedCity =
                    low.includes("hyderabad") || low.includes("telangana")
                      ? "Hyderabad"
                      : low.includes("bengaluru") || low.includes("bangalore")
                      ? "Bengaluru"
                      : low.includes("chennai")
                      ? "Chennai"
                      : low.includes("delhi")
                      ? "Delhi"
                      : low.includes("mumbai")
                      ? "Mumbai"
                      : low.includes("pune")
                      ? "Pune"
                      : undefined;
                  try {
                    await updateProfile({
                      delivery_address: address,
                      ...(detectedCity ? { city: detectedCity } : {}),
                    });
                    pushToast("success", "Delivery location saved.");
                    setLocationModalOpen(false);
                  } catch (err) {
                    pushToast(
                      "error",
                      err instanceof ApiError ? err.message : "Could not save location."
                    );
                  }
                }}
              />
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
