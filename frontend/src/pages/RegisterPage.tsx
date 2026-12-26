import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MapPin,
  ShieldCheck,
  User,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import registerHeroImg from "../assets/register-hero.jpg";
import { AuthMethodTabs, type AuthMethod } from "../components/auth/AuthMethodTabs";
import { GoogleSignInPanel } from "../components/auth/GoogleSignInPanel";
import { PhoneOtpForm } from "../components/auth/PhoneOtpForm";
import { Button } from "../components/common/Button";
import { TwiggyGenieLogo } from "../components/common/TwiggyGenieLogo";
import { useAuth } from "../contexts/AuthContext";
import { ApiError } from "../lib/apiClient";
import { SUPPORTED_CITIES } from "../lib/constants";
import type { AuthConfigResponse } from "../types/api";

export function RegisterPage() {
  const { register, logout, fetchAuthConfig } = useAuth();
  const navigate = useNavigate();

  const [method, setMethod] = useState<AuthMethod>("email");
  const [authConfig, setAuthConfig] = useState<AuthConfigResponse | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [city, setCity] = useState<string>("Bengaluru");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (method === "email" || authConfig !== null) return;
    let active = true;
    fetchAuthConfig()
      .then((cfg) => {
        if (active) setAuthConfig(cfg);
      })
      .catch(() => {
        if (active) {
          setAuthConfig({
            google_enabled: false,
            google_client_id: null,
            phone_otp_enabled: false,
            otp_expiry_seconds: 300,
            otp_resend_cooldown_seconds: 60,
          });
        }
      });
    return () => {
      active = false;
    };
  }, [method, authConfig, fetchAuthConfig]);

  const handleAuthSuccess = useCallback(() => {
    navigate("/", { replace: true });
  }, [navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!/^\d{6}$/.test(password)) {
      setError("Password must be strictly 6 numbers (digits 0-9).");
      return;
    }

    setIsSubmitting(true);
    try {
      const trimmedEmail = email.trim();
      await register({
        full_name: fullName.trim(),
        email: trimmedEmail,
        password,
        city,
        diet: "nonveg",
        allergens: [],
        budget: null,
        delivery_address: null,
      });
      await logout();
      navigate("/login", {
        replace: true,
        state: { email: trimmedEmail, registered: true },
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Registration failed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-cream lg:grid lg:grid-cols-12">
      {/* Left Split Panel — Editorial Food Photography & Brand Storytelling */}
      <aside className="relative flex flex-col justify-between overflow-hidden bg-ink text-white lg:col-span-5 lg:min-h-screen">
        <img
          src={registerHeroImg}
          alt="Fresh gourmet Indian dishes including saffron biryani and crispy masala dosa"
          className="absolute inset-0 h-full w-full object-cover object-center"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-ink-900/95 via-ink-900/70 to-ink-900/55 lg:bg-gradient-to-br lg:from-ink-900/85 lg:via-ink-900/65 lg:to-ink/85"
        />

        <div className="relative z-10 flex flex-col justify-between gap-8 p-6 sm:p-10 lg:h-full lg:p-12">
          {/* Brand Logo */}
          <div className="flex items-center gap-3">
            <TwiggyGenieLogo size="md" />
            <div>
              <span className="text-xl font-extrabold tracking-tight text-white">
                Twiggy
              </span>
              <p className="text-xs font-medium text-magic/90">AI Food Commerce</p>
            </div>
          </div>

          {/* Tagline & Short Promo */}
          <div className="max-w-md space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-xs font-semibold text-magic-soft backdrop-blur-sm">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Server-enforced dietary & allergen safety
            </div>

            <h2 className="text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-4xl">
              Your cravings. Your rules. Your Genie.
            </h2>

            <p className="text-sm leading-relaxed text-ink-200 sm:text-base">
              Discover curated dishes across top kitchens with automatic Jain, dietary, allergen,
              and budget guardrails—whether you browse or order naturally with AI.
            </p>
          </div>

          {/* Subtle Trust Footer */}
          <div className="hidden grid-cols-3 gap-3 border-t border-white/15 pt-6 text-xs text-ink-200 lg:grid">
            <div>
              <p className="font-bold text-white">120+ Kitchens</p>
              <p className="mt-0.5 text-ink-300">Across 6 major cities</p>
            </div>
            <div>
              <p className="font-bold text-white">Zero Allergen Risk</p>
              <p className="mt-0.5 text-ink-300">Fail-closed protection</p>
            </div>
            <div>
              <p className="font-bold text-white">Explicit Consent</p>
              <p className="mt-0.5 text-ink-300">Two-step &gt; ₹2,000 gate</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Right Split Panel — Registration Card */}
      <main className="flex items-center justify-center px-4 py-8 sm:px-8 lg:col-span-7 lg:py-10">
        <div className="w-full max-w-2xl rounded-3xl border border-ink-200/80 bg-white p-6 shadow-xl shadow-ink/5 sm:p-9">
          <div className="mb-6">
            <h1 className="text-2xl font-extrabold tracking-tight text-ink-900 sm:text-3xl">
              Create Your Account
            </h1>
            <p className="mt-1.5 text-sm text-ink-600">
              Set your preferences once—Twiggy enforces them on every cart and order.
            </p>
          </div>

          <AuthMethodTabs
            value={method}
            onChange={(next) => {
              setMethod(next);
              setError(null);
            }}
          />

          {method === "phone" ? (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="reg-phone-name"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-600"
                >
                  Full Name
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-ink-400" />
                  <input
                    id="reg-phone-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Aarav Sharma"
                    className="w-full rounded-xl border border-ink-200 bg-cream/50 py-2.5 pl-10 pr-3.5 text-sm text-ink-900 transition focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
                  />
                </div>
              </div>
              <PhoneOtpForm
                purpose="register"
                phoneOtpEnabled={authConfig?.phone_otp_enabled ?? null}
                onSuccess={handleAuthSuccess}
                registrationProfile={{
                  full_name: fullName,
                  email: email.trim() || null,
                  diet: "nonveg",
                  allergens: [],
                  city,
                  budget: null,
                  delivery_address: null,
                }}
              />
            </div>
          ) : method === "google" ? (
            <GoogleSignInPanel
              mode="register"
              googleEnabled={authConfig?.google_enabled ?? null}
              googleClientId={authConfig?.google_client_id ?? null}
              onSuccess={handleAuthSuccess}
              registrationProfile={{
                diet: "nonveg",
                allergens: [],
                city,
                budget: null,
                delivery_address: null,
              }}
            />
          ) : null}

          {method === "email" && error ? (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className={method === "email" ? "space-y-5" : "hidden"}>
            {/* Identity Fields */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="reg-name"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-600"
                >
                  Full Name
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-ink-400" />
                  <input
                    id="reg-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Aarav Sharma"
                    className="w-full rounded-xl border border-ink-200 bg-cream/50 py-2.5 pl-10 pr-3.5 text-sm text-ink-900 transition focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="reg-email"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-600"
                >
                  Email
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-ink-400" />
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl border border-ink-200 bg-cream/50 py-2.5 pl-10 pr-3.5 text-sm text-ink-900 transition focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
                  />
                </div>
              </div>
            </div>

            {/* Password & City */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="reg-password"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-600"
                >
                  Password (6 numbers)
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-ink-400" />
                  <input
                    id="reg-password"
                    type={showPassword ? "text" : "password"}
                    inputMode="numeric"
                    pattern="\d{6}"
                    minLength={6}
                    maxLength={6}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="••••••"
                    className="w-full rounded-xl border border-ink-200 bg-cream/50 py-2.5 pl-10 pr-10 text-sm tracking-widest text-ink-900 transition focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-2.5 rounded-md p-0.5 text-ink-400 hover:text-ink-700"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="reg-city"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-600"
                >
                  City
                </label>
                <div className="relative">
                  <MapPin className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-brand-500" />
                  <select
                    id="reg-city"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full rounded-xl border border-ink-200 bg-cream/50 py-2.5 pl-10 pr-3.5 text-sm font-medium text-ink-900 transition focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
                  >
                    {SUPPORTED_CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <Button
              type="submit"
              size="lg"
              className="w-full py-3 text-base shadow-lg shadow-brand-500/25"
              disabled={isSubmitting}
            >
              {isSubmitting ? "Creating account..." : "Create Account"}
            </Button>
          </form>

          <p className="mt-6 border-t border-ink-100 pt-5 text-center text-sm text-ink-600">
            Already have an account?{" "}
            <Link to="/login" className="font-semibold text-brand-600 hover:underline">
              Sign in →
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
