import { useState } from "react";
import {
  Compass,
  LogOut,
  MapPin,
  ReceiptText,
  ShoppingBag,
  Sparkles,
  UserCircle2,
} from "lucide-react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../../contexts/AuthContext";
import { useCart } from "../../contexts/CartContext";
import { CartDrawer } from "../cart/CartDrawer";
import { GenieChatbotWidget } from "../chat/GenieChatbotWidget";
import { TwiggyGenieLogo } from "../common/TwiggyGenieLogo";

export function AppShell() {
  const { user, logout } = useAuth();
  const { cart, setDrawerOpen } = useCart();
  const navigate = useNavigate();
  const location = useLocation();
  const [genieOpen, setGenieOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1.5 text-sm font-semibold transition lg:px-3.5 ${
      isActive
        ? "bg-brand-500 text-white shadow-sm shadow-brand-500/25"
        : "text-ink-600 hover:bg-brand-50 hover:text-brand-700"
    }`;

  const mobileTabClass = ({ isActive }: { isActive: boolean }) =>
    `flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-semibold transition ${
      isActive ? "text-brand-600" : "text-ink-500"
    }`;

  return (
    <div className="min-h-screen bg-cream pb-16 md:pb-0">
      <header className="sticky top-0 z-30 border-b border-ink-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <div className="flex shrink-0 items-center gap-2.5 lg:gap-3.5">
            <Link to="/" className="flex shrink-0 items-center gap-2 whitespace-nowrap text-lg font-extrabold text-ink">
              <TwiggyGenieLogo size="sm" />
              <span className="tracking-tight">
                Twiggy
              </span>
            </Link>

            {user ? (
              <span className="hidden items-center gap-1.5 whitespace-nowrap rounded-full border border-magic/60 bg-magic-soft px-3 py-1 text-xs font-semibold text-ink lg:inline-flex">
                <MapPin className="h-3.5 w-3.5 text-brand-500" />
                {user.profile.city}
              </span>
            ) : null}
          </div>

          <nav className="hidden items-center gap-1 md:flex lg:gap-1.5" aria-label="Main navigation">
            <NavLink to="/" end className={navLinkClass}>
              <Compass className="h-4 w-4" />
              Discover
            </NavLink>
            <NavLink to="/orders" className={navLinkClass}>
              <ReceiptText className="h-4 w-4" />
              Orders
            </NavLink>
            <NavLink to="/profile" className={navLinkClass}>
              <UserCircle2 className="h-4 w-4" />
              Profile
            </NavLink>
          </nav>

          <div className="flex items-center gap-2">
            {location.pathname !== "/chat" ? (
              <button
                type="button"
                onClick={() => setGenieOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-3.5 py-2 text-sm font-bold text-white shadow-sm shadow-brand-600/25 transition hover:bg-brand-700"
                aria-label="Ask Genie"
              >
                <Sparkles className="h-4 w-4" />
                <span>Ask Genie</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="relative inline-flex items-center gap-2 rounded-full border border-brand-200 bg-magic-soft px-3.5 py-2 text-sm font-semibold text-ink-900 shadow-sm transition hover:border-brand-300 hover:bg-brand-100/70"
              aria-label="Open cart"
            >
              <ShoppingBag className="h-4 w-4 text-brand-600" />
              <span className="hidden sm:inline">Cart</span>
              {cart && cart.item_count > 0 ? (
                <span className="rounded-full bg-brand-500 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white tabular-nums">
                  {cart.item_count}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="hidden items-center gap-1.5 rounded-full px-2.5 py-2 text-sm font-medium text-ink-500 transition hover:bg-brand-50 hover:text-brand-700 md:inline-flex"
              aria-label="Log out"
              title="Log out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>

      <nav
        className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-4 border-t border-ink-200/80 bg-white/95 backdrop-blur md:hidden"
        aria-label="Mobile navigation"
      >
        <NavLink to="/" end className={mobileTabClass}>
          <Compass className="h-5 w-5" />
          Discover
        </NavLink>
        <NavLink to="/cart" className={mobileTabClass}>
          <ShoppingBag className="h-5 w-5" />
          Cart{cart && cart.item_count > 0 ? ` (${cart.item_count})` : ""}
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
    </div>
  );
}
