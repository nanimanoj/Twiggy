import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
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
  }, [fetchAuthConfig]);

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
    <div className="min-h-screen w-full overflow-x-hidden bg-[#FFFBF7] text-[#25211F] lg:grid lg:grid-cols-12">
      {/* Left Split Panel — Minimal Editorial Food Photography & Twiggy Genie Branding */}
      <aside className="relative flex flex-col justify-between overflow-hidden bg-[#25211F] text-white lg:col-span-6 lg:min-h-screen">
        <img
          src={registerHeroImg}
          alt="Fresh gourmet Indian biryani, dosa, and curries"
          className="absolute inset-0 h-full w-full object-cover object-center transition-transform duration-700 hover:scale-[1.02]"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#25211F]/95 via-[#25211F]/55 to-[#25211F]/40 lg:bg-gradient-to-br lg:from-[#25211F]/80 lg:via-[#25211F]/45 lg:to-[#25211F]/85"
        />

        <div className="relative z-10 flex h-full flex-col justify-between gap-6 p-6 sm:p-10 lg:p-14">
          {/* Brand Logo */}
          <Link to="/" className="inline-flex w-fit items-center gap-3">
            <TwiggyGenieLogo size="md" />
            <div className="leading-tight">
              <span className="text-xl font-extrabold tracking-tight text-white">
                Twiggy Genie
              </span>
            </div>
          </Link>

          {/* Editorial Headline */}
          <div className="max-w-md space-y-3 py-4 lg:py-0">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-semibold text-white backdrop-blur-md">
              <Sparkles className="h-3.5 w-3.5 text-[#F97316]" />
              AI-powered, allergen &amp; budget safe
            </div>
            <h2 className="text-3xl font-extrabold leading-[1.15] tracking-tight text-white sm:text-4xl lg:text-[42px]">
              Your cravings. Your rules. Your Genie.
            </h2>
            <p className="text-sm leading-relaxed text-white/80 sm:text-base">
              Order with your diet, blocked allergens, and spending limit enforced automatically
              by Twiggy Genie.
            </p>
          </div>

          {/* Subtle Trust Footer (Desktop) */}
          <div className="hidden items-center gap-6 border-t border-white/15 pt-5 text-xs font-medium text-white/80 lg:flex">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Verified OTP Login
            </span>
            <span>6 Cities</span>
            <span>120+ Restaurants</span>
          </div>
        </div>
      </aside>

      {/* Right Split Panel — Clean Minimal Login Card */}
      <main className="flex items-center justify-center bg-[#FFFBF7] px-4 py-10 sm:px-8 lg:col-span-6 lg:px-14">
        <div className="w-full max-w-[440px] rounded-3xl border border-[#25211F]/10 bg-white p-6 shadow-[0_12px_40px_rgba(37,33,31,0.06)] transition-shadow sm:p-9">
          {/* Card Header */}
          <div className="mb-6">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#F97316]">
              Welcome to Twiggy Genie
            </p>
            <h1 className="mt-1.5 text-2xl font-extrabold tracking-tight text-[#25211F] sm:text-[28px]">
              Login or create an account
            </h1>
            <p className="mt-1.5 text-sm text-[#25211F]/65">
              Sign in quickly with your mobile number, Google, or email.
            </p>
          </div>

          {/* Auth Method Tabs — Mobile OTP primary, plus Google and Email */}
          <AuthMethodTabs
            value={method}
            onChange={(next) => {
              setMethod(next);
              setError(null);
            }}
            methods={["phone", "google", "email"]}
          />

          {/* Primary Content Area */}
          {method === "phone" ? (
            <div className="space-y-4">
              <PhoneOtpForm
                purpose="login"
                submitLabel="Continue"
                phoneOtpEnabled={authConfig?.phone_otp_enabled ?? null}
                onSuccess={handleAuthSuccess}
              />

              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center" aria-hidden="true">
                  <div className="w-full border-t border-[#25211F]/10" />
                </div>
                <div className="relative flex justify-center">
                  <span className="bg-white px-3 text-[11px] font-semibold uppercase tracking-wider text-[#25211F]/45">
                    or continue with
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setMethod("google");
                  setError(null);
                }}
                className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-[#25211F]/15 bg-white px-4 py-2.5 text-sm font-semibold text-[#25211F] transition hover:border-[#F97316]/40 hover:bg-[#FFFBF7]"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4">
                  <path
                    fill="#4285F4"
                    d="M21.35 11.1H12v2.9h5.35c-.23 1.4-1.64 4.1-5.35 4.1-3.22 0-5.85-2.66-5.85-5.95S8.78 6.2 12 6.2c1.83 0 3.06.78 3.76 1.45l2.56-2.46C16.68 3.66 14.55 2.7 12 2.7 6.86 2.7 2.7 6.86 2.7 12s4.16 9.3 9.3 9.3c5.37 0 8.93-3.77 8.93-9.08 0-.61-.07-1.08-.15-1.12z"
                  />
                  <path
                    fill="#34A853"
                    d="M3.73 7.72l2.38 1.75C6.75 7.6 9.14 6.2 12 6.2c1.83 0 3.06.78 3.76 1.45l2.56-2.46C16.68 3.66 14.55 2.7 12 2.7c-3.59 0-6.7 2.02-8.27 5.02z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M12 21.3c2.48 0 4.56-.82 6.08-2.22l-2.81-2.31c-.78.54-1.82.92-3.27.92-3.68 0-5.08-2.66-5.33-4.05L4.23 15.5c1.56 3.09 4.74 5.8 7.77 5.8z"
                  />
                  <path
                    fill="#EA4335"
                    d="M4.23 15.5l2.44-1.86A5.95 5.95 0 0 1 6.15 12c0-.58.1-1.14.27-1.66L3.73 7.72A9.25 9.25 0 0 0 2.7 12c0 1.25.25 2.44.71 3.5h.82z"
                  />
                </svg>
                Continue with Google
              </button>
            </div>
          ) : method === "google" ? (
            <GoogleSignInPanel
              mode="login"
              googleEnabled={authConfig?.google_enabled ?? null}
              googleClientId={authConfig?.google_client_id ?? null}
              onSuccess={handleAuthSuccess}
            />
          ) : (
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
                    className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#25211F]/70"
                  >
                    Email
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[#25211F]/40" />
                    <input
                      id="login-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-xl border border-[#25211F]/15 bg-[#FFFBF7] py-2.5 pl-10 pr-3.5 text-sm text-[#25211F] transition focus:border-[#F97316] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#F97316]/20"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#25211F]/70"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-[#25211F]/40" />
                    <input
                      id="login-password"
                      type={showPassword ? "text" : "password"}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-[#25211F]/15 bg-[#FFFBF7] py-2.5 pl-10 pr-10 text-sm text-[#25211F] transition focus:border-[#F97316] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#F97316]/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-3 top-2.5 rounded-md p-0.5 text-[#25211F]/45 hover:text-[#25211F]"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <Button
                  type="submit"
                  size="lg"
                  className="mt-2 w-full rounded-xl bg-[#F97316] py-3 text-base font-bold text-white shadow-md shadow-[#F97316]/25 transition hover:bg-[#EA580C]"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? "Signing in..." : "Sign In"}
                </Button>
              </form>
            </>
          )}

          {/* Footer Link */}
          <p className="mt-6 border-t border-[#25211F]/10 pt-5 text-center text-sm text-[#25211F]/65">
            New to Twiggy Genie?{" "}
            <Link
              to="/register"
              className="font-bold text-[#F97316] transition hover:text-[#EA580C] hover:underline"
            >
              Create account →
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
