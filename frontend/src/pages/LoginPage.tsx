import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import registerHeroImg from "../assets/register-hero.jpg";
import { AuthMethodTabs, type AuthMethod } from "../components/auth/AuthMethodTabs";
import { GoogleSignInPanel } from "../components/auth/GoogleSignInPanel";
import { PhoneOtpForm } from "../components/auth/PhoneOtpForm";
import { Button } from "../components/common/Button";
import { TwiggyGenieLogo } from "../components/common/TwiggyGenieLogo";
import { useAuth } from "../contexts/AuthContext";
import { ApiError } from "../lib/apiClient";
import type { AuthConfigResponse } from "../types/api";

export function LoginPage() {
  const { login, fetchAuthConfig } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const locationState = location.state as {
    from?: string;
    email?: string;
    registered?: boolean;
  } | null;
  const from = locationState?.from || "/";

  const [method, setMethod] = useState<AuthMethod>("phone");
  const [authConfig, setAuthConfig] = useState<AuthConfigResponse | null>(null);
  const [email, setEmail] = useState(locationState?.email || "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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
    navigate(from, { replace: true });
  }, [navigate, from]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await login({ email: email.trim(), password });
      navigate(from, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-cream lg:grid lg:grid-cols-12">
      {/* Left Split Panel — Matching Editorial Food Photography & Branding */}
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
          <div className="flex items-center gap-3">
            <TwiggyGenieLogo size="md" />
            <div>
              <span className="text-xl font-extrabold tracking-tight text-white">
                Twiggy
              </span>
              <p className="text-xs font-medium text-magic/90">AI Food Commerce</p>
            </div>
          </div>

          <div className="max-w-md space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-xs font-semibold text-magic-soft backdrop-blur-sm">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Diet, allergen &amp; budget protected
            </div>

            <h2 className="text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-4xl">
              Welcome back. Your cravings are waiting.
            </h2>

            <p className="text-sm leading-relaxed text-ink-200 sm:text-base">
              Pick up right where you left off—your saved dietary rules, blocked allergens, active
              cart, and live order tracking are ready for you.
            </p>
          </div>

          <div className="hidden grid-cols-3 gap-3 border-t border-white/15 pt-6 text-xs text-ink-200 lg:grid">
            <div>
              <p className="font-bold text-white">Safety-First AI</p>
              <p className="mt-0.5 text-ink-300">Natural-language ordering</p>
            </div>
            <div>
              <p className="font-bold text-white">Live Tracking</p>
              <p className="mt-0.5 text-ink-300">Real-time order timeline</p>
            </div>
            <div>
              <p className="font-bold text-white">Explicit Consent</p>
              <p className="mt-0.5 text-ink-300">Verified order previews</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Right Split Panel — Sign In Card */}
      <main className="flex items-center justify-center px-4 py-10 sm:px-8 lg:col-span-7">
        <div className="w-full max-w-md rounded-3xl border border-ink-200/80 bg-white p-7 shadow-xl shadow-ink/5 sm:p-9">
          <div className="mb-6">
            <h1 className="text-2xl font-extrabold tracking-tight text-ink-900 sm:text-3xl">
              Sign In
            </h1>
            <p className="mt-1.5 text-sm text-ink-600">
              Sign in to access your personalized menu and Twiggy assistant.
            </p>
          </div>

          <AuthMethodTabs
            value={method}
            onChange={(next) => {
              setMethod(next);
              setError(null);
            }}
            methods={["phone", "google"]}
          />

          {method === "email" ? (
            <>
              {locationState?.registered && !error ? (
                <div
                  role="status"
                  className="mb-5 flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
                >
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>Account created! Sign in with your email and 6-digit password.</span>
                </div>
              ) : null}

              {error ? (
                <div
                  role="alert"
                  className="mb-5 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>{error}</span>
                </div>
              ) : null}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-email"
                    className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-600"
                  >
                    Email
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-ink-400" />
                    <input
                      id="login-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-xl border border-ink-200 bg-cream/50 py-2.5 pl-10 pr-3.5 text-sm text-ink-900 transition focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-600"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-ink-400" />
                    <input
                      id="login-password"
                      type={showPassword ? "text" : "password"}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-ink-200 bg-cream/50 py-2.5 pl-10 pr-10 text-sm text-ink-900 transition focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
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

                <Button
                  type="submit"
                  size="lg"
                  className="mt-2 w-full py-3 text-base shadow-lg shadow-brand-500/25"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? "Signing in..." : "Sign In"}
                </Button>
              </form>
            </>
          ) : method === "phone" ? (
            <PhoneOtpForm
              purpose="login"
              phoneOtpEnabled={authConfig?.phone_otp_enabled ?? null}
              onSuccess={handleAuthSuccess}
            />
          ) : (
            <GoogleSignInPanel
              mode="login"
              googleEnabled={authConfig?.google_enabled ?? null}
              googleClientId={authConfig?.google_client_id ?? null}
              onSuccess={handleAuthSuccess}
            />
          )}

          <p className="mt-6 border-t border-ink-100 pt-5 text-center text-sm text-ink-600">
            New to Twiggy?{" "}
            <Link to="/register" className="font-semibold text-brand-600 hover:underline">
              Create account →
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
