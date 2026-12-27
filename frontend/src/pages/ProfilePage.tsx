import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ChevronRight,
  CreditCard,
  Home,
  LocateFixed,
  LogOut,
  MapPin,
  Package,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  User as UserIcon,
  Wallet,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { DeliveryAddressMapPicker } from "../components/cart/DeliveryAddressMapPicker";
import { Badge } from "../components/common/Badge";
import { Button } from "../components/common/Button";
import { useAuth } from "../contexts/AuthContext";
import { useCart } from "../contexts/CartContext";
import { useToast } from "../contexts/ToastContext";
import { ApiError, apiRequest } from "../lib/apiClient";
import {
  DIET_CHOICES,
  getDietStorageKey,
  KNOWN_ALLERGENS,
  resolveDietChoice,
  SUPPORTED_CITIES,
  type DietChoice,
} from "../lib/constants";
import { formatDateTime, formatPaiseToINR } from "../lib/format";
import type { OrderListResponse, OrderResponse } from "../types/api";

type ProfileTab = "orders" | "addresses" | "payments" | "preferences";

interface PaymentSummary {
  payment_id: string;
  order_id: string | null;
  status: string;
  amount_paise: number;
  method: string | null;
  gateway_order_id?: string | null;
  created_at: string;
}

interface PaymentListResponse {
  payments: PaymentSummary[];
}

function getInitials(name: string, email: string): string {
  const source = (name || email || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function orderStatusVariant(status: string): "veg" | "warning" | "danger" | "brand" | "neutral" {
  if (status === "DELIVERED") return "veg";
  if (status === "CANCELLED") return "danger";
  if (status === "PREPARING" || status === "READY_FOR_PICKUP" || status === "OUT_FOR_DELIVERY") {
    return "brand";
  }
  return "warning";
}

function paymentStatusVariant(status: string): "veg" | "warning" | "danger" | "neutral" {
  const upper = status.toUpperCase();
  if (upper === "CAPTURED" || upper === "PAID" || upper === "SUCCESS") return "veg";
  if (upper === "FAILED" || upper === "CANCELLED") return "danger";
  if (upper === "CREATED" || upper === "PENDING") return "warning";
  return "neutral";
}

export function ProfilePage() {
  const { user, updateProfile, logout } = useAuth();
  const { cart, refreshCart } = useCart();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<ProfileTab>("orders");
  const [orders, setOrders] = useState<OrderResponse[]>([]);
  const [payments, setPayments] = useState<PaymentSummary[]>([]);
  const [isLoadingMeta, setIsLoadingMeta] = useState(true);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [gender, setGender] = useState("prefer_not_to_say");
  const [city, setCity] = useState<string>("Bengaluru");
  const [diet, setDiet] = useState<DietChoice>("both");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [addressSearch, setAddressSearch] = useState("");
  const [showAddressPicker, setShowAddressPicker] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    setFullName(user.full_name);
    setEmail(user.email);
    setGender(localStorage.getItem(`twiggy_gender_${user.id}`) || "prefer_not_to_say");
    setCity(user.profile.city);
    setDiet(resolveDietChoice(user.id, user.profile.diet));
    setAllergens(user.profile.allergens);
    setBudget(user.profile.budget_rupees !== null ? String(user.profile.budget_rupees) : "");
    setDeliveryAddress(user.profile.delivery_address || "");
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setIsLoadingMeta(true);

    Promise.allSettled([
      apiRequest<OrderListResponse>("/api/orders?limit=20&offset=0"),
      apiRequest<PaymentListResponse>("/api/payments?limit=20&offset=0"),
    ])
      .then(([ordersRes, paymentsRes]) => {
        if (cancelled) return;
        if (ordersRes.status === "fulfilled") {
          setOrders(ordersRes.value.orders || []);
        }
        if (paymentsRes.status === "fulfilled") {
          setPayments(paymentsRes.value.payments || []);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingMeta(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  const totalSpentPaise = useMemo(
    () =>
      orders
        .filter((o) => o.status !== "CANCELLED")
        .reduce((sum, o) => sum + o.grand_total_paise, 0),
    [orders]
  );

  const cartItemCount = cart?.item_count ?? 0;

  if (!user) return null;

  const toggleAllergen = (value: string) => {
    setAllergens((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value]
    );
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedBudget = budget.trim();
    const parsedBudget = trimmedBudget ? Number(trimmedBudget) : null;
    if (parsedBudget !== null && (!Number.isFinite(parsedBudget) || parsedBudget <= 0)) {
      pushToast("error", "Budget must be a positive number in rupees.");
      return;
    }

    const selectedOption = DIET_CHOICES.find((opt) => opt.value === diet) ?? DIET_CHOICES[2];
    setIsSaving(true);
    try {
      localStorage.setItem(getDietStorageKey(user.id), diet);
      localStorage.setItem(`twiggy_gender_${user.id}`, gender);
      const trimmedEmail = email.trim().toLowerCase();
      await updateProfile({
        full_name: fullName.trim(),
        ...(trimmedEmail && trimmedEmail !== user.email ? { email: trimmedEmail } : {}),
        city,
        diet: selectedOption.backendDiet,
        allergens,
        budget: parsedBudget,
        clear_budget: parsedBudget === null,
        delivery_address: deliveryAddress.trim() || "",
      });
      await refreshCart();
      pushToast("success", "Profile updated and cart safety re-validated.");
    } catch (err) {
      pushToast("error", err instanceof ApiError ? err.message : "Could not save profile.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const selectedDietLabel =
    DIET_CHOICES.find((opt) => opt.value === diet)?.label ?? user.profile.diet;
  const activeSafetyCount =
    1 + allergens.length + (user.profile.budget_rupees !== null ? 1 : 0);

  const navItems: Array<{
    id: ProfileTab;
    label: string;
    subtitle: string;
    icon: typeof Package;
  }> = [
    {
      id: "orders",
      label: "Past Orders",
      subtitle: `${orders.length} order${orders.length === 1 ? "" : "s"} placed`,
      icon: Package,
    },
    {
      id: "addresses",
      label: "Saved Addresses",
      subtitle: user.profile.city,
      icon: MapPin,
    },
    {
      id: "payments",
      label: "Payments & Refunds",
      subtitle: `${payments.length} transaction${payments.length === 1 ? "" : "s"}`,
      icon: CreditCard,
    },
    {
      id: "preferences",
      label: "Safety & Preferences",
      subtitle: "Diet, allergens & budget",
      icon: ShieldCheck,
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Swiggy / Zomato-style hero profile header */}
      <section className="overflow-hidden rounded-3xl bg-gradient-to-br from-ink-900 via-ink-800 to-brand-700 text-white shadow-lg shadow-ink/10">
        <div className="flex flex-wrap items-center justify-between gap-5 p-6 sm:p-8">
          <div className="flex items-center gap-4 sm:gap-5">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border-2 border-white/25 bg-brand-500 text-2xl font-extrabold text-white shadow-md sm:h-20 sm:w-20 sm:text-3xl">
              {getInitials(user.full_name, user.email)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-2xl font-extrabold sm:text-3xl">
                  {user.full_name || "Twiggy Member"}
                </h1>
                <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-magic">
                  {selectedDietLabel}
                </span>
              </div>
              <p className="mt-1 truncate text-sm text-white/80">{user.email}</p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-white/80">
                <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1">
                  <MapPin className="h-3 w-3 text-magic" />
                  {user.profile.city}
                </span>
                {allergens.length > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/25 px-2.5 py-1 text-rose-100">
                    <ShieldAlert className="h-3 w-3" />
                    Blocking: {allergens.join(", ")}
                  </span>
                ) : null}
                {user.profile.budget_rupees !== null ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-1 text-emerald-100">
                    <Wallet className="h-3 w-3" />
                    Budget: ₹{user.profile.budget_rupees}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setActiveTab("preferences")}
              className="!border-white/25 !bg-white/10 !text-white hover:!bg-white/20"
            >
              <UserIcon className="h-4 w-4" />
              Edit Profile
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleLogout}
              className="!border-white/25 !bg-white !text-ink hover:!bg-cream"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </Button>
          </div>
        </div>

        {/* Account stats strip */}
        <div className="grid grid-cols-2 divide-x divide-y divide-white/10 border-t border-white/10 bg-black/15 sm:grid-cols-4 sm:divide-y-0">
          <div className="px-5 py-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-white/65">
              Total Orders
            </p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums">
              {isLoadingMeta ? "—" : orders.length}
            </p>
          </div>
          <div className="px-5 py-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-white/65">
              Total Spent
            </p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums">
              {isLoadingMeta ? "—" : formatPaiseToINR(totalSpentPaise)}
            </p>
          </div>
          <div className="px-5 py-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-white/65">
              Safety Rules
            </p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums">{activeSafetyCount}</p>
          </div>
          <div className="px-5 py-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-white/65">
              Cart Items
            </p>
            <p className="mt-1 text-2xl font-extrabold tabular-nums">{cartItemCount}</p>
          </div>
        </div>
      </section>

      {/* Main two-column Swiggy/Zomato account layout */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Sidebar Menu */}
        <aside className="space-y-4 lg:col-span-4">
          <div className="overflow-hidden rounded-3xl border border-ink-200/80 bg-white shadow-sm shadow-ink/5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex w-full items-center gap-3.5 border-b border-ink-100 px-5 py-4 text-left transition last:border-b-0 ${
                    active ? "bg-brand-50 text-brand-700" : "hover:bg-cream text-ink-800"
                  }`}
                >
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                      active ? "bg-brand-500 text-white" : "bg-cream text-ink-600"
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold">{item.label}</span>
                    <span className="block truncate text-xs text-ink-500">{item.subtitle}</span>
                  </span>
                  <ChevronRight
                    className={`h-4 w-4 shrink-0 ${active ? "text-brand-500" : "text-ink-300"}`}
                  />
                </button>
              );
            })}
          </div>

          {/* Quick shortcut card to Genie AI */}
          <Link
            to="/chat"
            className="flex items-center gap-3.5 rounded-3xl border border-magic-border bg-magic-soft p-5 transition hover:shadow-md"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-500 text-white shadow-sm">
              <Sparkles className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-extrabold text-ink">Ask Twiggy Genie</p>
              <p className="text-xs text-ink-600">
                Get safe dish picks tailored to your diet & budget
              </p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-ink-500" />
          </Link>
        </aside>

        {/* Right Content Panel */}
        <div className="lg:col-span-8">
          {activeTab === "orders" ? (
            <section className="rounded-3xl border border-ink-200/80 bg-white p-6 shadow-sm shadow-ink/5">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-extrabold text-ink">Past Orders</h2>
                  <p className="text-xs text-ink-500">
                    Track live orders or revisit what you ordered recently
                  </p>
                </div>
                <Link
                  to="/orders"
                  className="text-xs font-bold text-brand-600 hover:underline"
                >
                  View all orders →
                </Link>
              </div>

              {isLoadingMeta ? (
                <p className="py-8 text-center text-sm text-ink-500">Loading your orders...</p>
              ) : orders.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-ink-200 bg-cream/60 p-8 text-center">
                  <ShoppingBag className="mx-auto h-9 w-9 text-ink-300" />
                  <p className="mt-3 text-sm font-bold text-ink">No orders yet</p>
                  <p className="mt-1 text-xs text-ink-500">
                    Explore restaurants in {user.profile.city} and place your first order.
                  </p>
                  <Link
                    to="/"
                    className="mt-4 inline-flex items-center rounded-xl bg-brand-500 px-4 py-2 text-xs font-bold text-white hover:bg-brand-600"
                  >
                    Browse Restaurants
                  </Link>
                </div>
              ) : (
                <div className="space-y-3">
                  {orders.slice(0, 6).map((order) => (
                    <div
                      key={order.order_id}
                      className="rounded-2xl border border-ink-200/80 p-4 transition hover:border-brand-300"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-extrabold text-ink">
                            {order.restaurant_name || "Restaurant"}
                          </p>
                          <p className="text-xs text-ink-500">
                            {order.order_number} • {formatDateTime(order.placed_at)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant={orderStatusVariant(order.status)}>
                            {order.status.replaceAll("_", " ")}
                          </Badge>
                          <span className="text-sm font-extrabold tabular-nums text-ink">
                            {formatPaiseToINR(order.grand_total_paise)}
                          </span>
                        </div>
                      </div>
                      <p className="mt-2 truncate text-xs text-ink-600">
                        {order.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Link
                          to={`/orders/${encodeURIComponent(order.order_id)}/tracking`}
                          className="rounded-lg bg-brand-50 px-3 py-1.5 text-xs font-bold text-brand-700 hover:bg-brand-100"
                        >
                          Track Order
                        </Link>
                        <Link
                          to={`/orders/${encodeURIComponent(order.order_id)}`}
                          className="rounded-lg border border-ink-200 px-3 py-1.5 text-xs font-semibold text-ink-700 hover:bg-cream"
                        >
                          View Details
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {activeTab === "addresses" ? (
            <section className="space-y-4 rounded-3xl border border-ink-200/80 bg-slate-50/80 p-5 shadow-sm shadow-ink/5 sm:p-6">
              <div>
                <h2 className="text-xl font-extrabold tracking-tight text-slate-900">
                  Select a location
                </h2>
              </div>

              {/* Search bar matching reference */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-4 top-3.5 h-4 w-4 text-emerald-700" />
                <input
                  type="text"
                  value={addressSearch}
                  onChange={(e) => setAddressSearch(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === "Enter" && addressSearch.trim()) {
                      e.preventDefault();
                      const next = addressSearch.trim();
                      setDeliveryAddress(next);
                      try {
                        await updateProfile({ delivery_address: next });
                        pushToast("success", "Delivery address updated.");
                      } catch (err) {
                        pushToast(
                          "error",
                          err instanceof ApiError ? err.message : "Could not save address."
                        );
                      }
                    }
                  }}
                  placeholder="Search for area, street name..."
                  className="w-full rounded-2xl border border-slate-200 bg-white py-3 pl-11 pr-4 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-100"
                />
              </div>

              {/* Primary action rows: Use current location + Add Address */}
              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
                <button
                  type="button"
                  onClick={() => setShowAddressPicker(true)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-emerald-50/50"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
                      <LocateFixed className="h-4.5 w-4.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-emerald-700">Use current location</p>
                      <p className="truncate text-xs text-slate-500">
                        {user.profile.delivery_address || "Tap to select your GPS location"}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("preferences")}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-emerald-50/50"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
                      <Plus className="h-4.5 w-4.5" />
                    </span>
                    <p className="text-sm font-bold text-emerald-700">Add Address</p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                </button>
              </div>

              {showAddressPicker ? (
                <div className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
                  <DeliveryAddressMapPicker
                    city={user.profile.city}
                    autoDetect
                    onSelectAddress={async ({ address }) => {
                      setDeliveryAddress(address);
                      try {
                        await updateProfile({ delivery_address: address });
                        pushToast("success", "Delivery address saved from your location.");
                      } catch (err) {
                        pushToast(
                          "error",
                          err instanceof ApiError ? err.message : "Could not save address."
                        );
                      }
                    }}
                  />
                </div>
              ) : null}

              {/* Saved Addresses list */}
              <div className="space-y-2.5 pt-1">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
                  Saved Addresses
                </p>

                {user.profile.delivery_address ? (
                  <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
                    <div className="flex items-start gap-3">
                      <div className="flex flex-col items-center gap-1 pt-0.5 text-slate-500">
                        <Home className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-extrabold text-slate-900">Home</p>
                          <button
                            type="button"
                            onClick={() => setActiveTab("preferences")}
                            className="text-xs font-bold text-emerald-700 hover:underline"
                          >
                            Edit
                          </button>
                        </div>
                        <p className="mt-1 text-sm leading-relaxed text-slate-700">
                          {user.profile.delivery_address}
                        </p>
                        {user.phone_number ? (
                          <p className="mt-1 text-xs text-slate-500">
                            Phone number: {user.phone_number}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center">
                    <MapPin className="mx-auto h-6 w-6 text-slate-400" />
                    <p className="mt-2 text-sm font-semibold text-slate-800">
                      No location selected yet
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Tap &ldquo;Use current location&rdquo; or &ldquo;Add Address&rdquo; above to choose your delivery location.
                    </p>
                  </div>
                )}
              </div>
            </section>
          ) : null}

          {activeTab === "payments" ? (
            <section className="rounded-3xl border border-ink-200/80 bg-white p-6 shadow-sm shadow-ink/5">
              <div className="mb-5">
                <h2 className="text-lg font-extrabold text-ink">Payments & Refunds</h2>
                <p className="text-xs text-ink-500">
                  Recent checkout transactions and payment statuses
                </p>
              </div>

              {isLoadingMeta ? (
                <p className="py-8 text-center text-sm text-ink-500">Loading payments...</p>
              ) : payments.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-ink-200 bg-cream/60 p-8 text-center">
                  <CreditCard className="mx-auto h-9 w-9 text-ink-300" />
                  <p className="mt-3 text-sm font-bold text-ink">No payment history yet</p>
                  <p className="mt-1 text-xs text-ink-500">
                    Your UPI, card, and demo checkout transactions will appear here.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {payments.map((payment) => (
                    <div
                      key={payment.payment_id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink-200/80 p-4"
                    >
                      <div>
                        <p className="text-sm font-bold text-ink">
                          {payment.method ? payment.method.toUpperCase() : "Checkout Payment"}
                        </p>
                        <p className="text-xs text-ink-500">
                          {formatDateTime(payment.created_at)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <Badge variant={paymentStatusVariant(payment.status)}>
                          {payment.status}
                        </Badge>
                        <span className="text-sm font-extrabold tabular-nums text-ink">
                          {formatPaiseToINR(payment.amount_paise)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {activeTab === "preferences" ? (
            <section className="space-y-5 rounded-3xl border border-ink-200/80 bg-white p-6 shadow-sm shadow-ink/5">
              <div>
                <h2 className="text-lg font-extrabold text-ink">Profile & Safety Preferences</h2>
                <p className="text-xs text-ink-500">
                  Manage your account details, diet, allergens, and strict spending limit
                </p>
              </div>

              <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <p>
                  Updating your diet, allergens, or budget automatically invalidates pending order
                  confirmations and re-validates your active cart.
                </p>
              </div>

              <form onSubmit={handleSave} className="space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="prof-name"
                      className="mb-1 block text-xs font-semibold text-ink-700"
                    >
                      Full Name
                    </label>
                    <input
                      id="prof-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full rounded-xl border border-ink-300 px-3.5 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="prof-email"
                      className="mb-1 block text-xs font-semibold text-ink-700"
                    >
                      Email Address
                    </label>
                    <input
                      id="prof-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-xl border border-ink-300 px-3.5 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="prof-gender"
                      className="mb-1 block text-xs font-semibold text-ink-700"
                    >
                      Gender
                    </label>
                    <select
                      id="prof-gender"
                      value={gender}
                      onChange={(e) => setGender(e.target.value)}
                      className="w-full rounded-xl border border-ink-300 bg-white px-3.5 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
                    >
                      <option value="prefer_not_to_say">Prefer not to say</option>
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                      <option value="non_binary">Non-binary</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="prof-city"
                      className="mb-1 block text-xs font-semibold text-ink-700"
                    >
                      Default City
                    </label>
                    <select
                      id="prof-city"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full rounded-xl border border-ink-300 bg-white px-3.5 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
                    >
                      {SUPPORTED_CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <span className="mb-2 block text-xs font-semibold text-ink-700">
                    Dietary Preference
                  </span>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {DIET_CHOICES.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setDiet(opt.value)}
                        className={`rounded-xl border p-3 text-left transition ${
                          diet === opt.value
                            ? "border-brand-500 bg-brand-50"
                            : "border-ink-200 hover:bg-cream"
                        }`}
                      >
                        <p
                          className={`text-sm font-semibold ${
                            diet === opt.value ? "text-brand-700" : "text-ink-900"
                          }`}
                        >
                          {opt.label}
                        </p>
                        <p className="text-xs text-ink-500">{opt.description}</p>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="mb-2 block text-xs font-semibold text-ink-700">
                    Declared Allergens
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {KNOWN_ALLERGENS.map((item) => {
                      const active = allergens.includes(item.value);
                      return (
                        <button
                          key={item.value}
                          type="button"
                          onClick={() => toggleAllergen(item.value)}
                          className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                            active
                              ? "border-rose-400 bg-rose-50 text-rose-700"
                              : "border-ink-200 bg-white text-ink-600 hover:bg-cream"
                          }`}
                        >
                          {active ? `Blocked: ${item.label}` : item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="prof-budget"
                      className="mb-1 block text-xs font-semibold text-ink-700"
                    >
                      Strict Budget Limit (₹, blank = no limit)
                    </label>
                    <input
                      id="prof-budget"
                      type="number"
                      min="1"
                      step="1"
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      placeholder="No limit"
                      className="w-full rounded-xl border border-ink-300 px-3.5 py-2 text-sm tabular-nums focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="prof-address"
                      className="mb-1 block text-xs font-semibold text-ink-700"
                    >
                      Saved Delivery Address
                    </label>
                    <input
                      id="prof-address"
                      type="text"
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      placeholder="Apartment, street, area"
                      className="w-full rounded-xl border border-ink-300 px-3.5 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
                    />
                    <DeliveryAddressMapPicker
                      city={city}
                      onSelectAddress={({ address }) => {
                        setDeliveryAddress(address);
                        pushToast("success", "Address updated from map. Click Save Preferences to persist.");
                      }}
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button type="submit" size="lg" disabled={isSaving}>
                    {isSaving ? "Saving..." : "Save Preferences"}
                  </Button>
                </div>
              </form>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
