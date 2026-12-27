import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
} from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import registerHeroImg from "../assets/register-hero.jpg";
import { GoogleSignInPanel } from "../components/auth/GoogleSignInPanel";
import { PhoneOtpForm } from "../components/auth/PhoneOtpForm";
import { Button } from "../components/common/Button";
import { TwiggyGenieLogo } from "../components/common/TwiggyGenieLogo";
import { useAuth } from "../contexts/AuthContext";
import { ApiError } from "../lib/apiClient";
import type { AuthConfigResponse } from "../types/api";

type LoginMode = "phone" | "google" | "email";

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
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
  );
}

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

  const [mode, setMode] = useState<LoginMode>("phone");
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
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#FFFBF7] text-[#25211F] lg:grid lg:grid-cols-12">
      {/* Subtle decorative top-left orange accent blob */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-20 -top-20 z-10 h-56 w-56 rounded-full bg-[#F97316]/25 blur-2xl"
      />

      {/* Left Panel — Original Food Photo + Twiggy Genie Branding & Headline */}
      <aside className="relative flex flex-col justify-between overflow-hidden bg-[#25211F] text-white lg:col-span-6 lg:min-h-screen">
        <img
          src={registerHeroImg}
          alt="Fresh gourmet Indian biryani, dosa, and curries"
          className="absolute inset-0 h-full w-full object-cover object-center"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#25211F]/90 via-[#25211F]/50 to-[#25211F]/35 lg:bg-gradient-to-br lg:from-[#25211F]/75 lg:via-[#25211F]/45 lg:to-[#25211F]/80"
        />

        <div className="relative z-10 flex h-full flex-col justify-between gap-8 p-7 sm:p-10 lg:p-14">
          <div className="space-y-3">
            <Link to="/" className="inline-flex items-center gap-3">
              <TwiggyGenieLogo size="lg" />
              <div className="leading-[0.95]">
                <p className="text-3xl font-extrabold tracking-tight text-white">Twiggy</p>
                <p className="text-3xl font-extrabold tracking-tight text-[#F97316]">Genie</p>
              </div>
            </Link>
            <p className="max-w-xs text-sm font-semibold text-white/95">
              Your cravings. Your rules. Your Genie.
            </p>
          </div>

          <div className="space-y-1 pb-2 lg:pb-6">
            <h2 className="text-4xl font-extrabold leading-[1.08] tracking-tight text-white sm:text-5xl lg:text-[52px]">
              Good Food.
              <br />
              Great Mood.
              <br />
              <span className="italic text-[#F97316]">Every Time.</span>
            </h2>
          </div>
        </div>
      </aside>

      {/* Right Panel — Clean Floating Login Card (NO bike illustration) */}
      <main className="relative flex items-center justify-center bg-[#FFFBF7] px-4 py-10 sm:px-8 lg:col-span-6 lg:px-14">
        <div className="relative w-full max-w-[440px] overflow-hidden rounded-[2rem] border border-[#25211F]/10 bg-white p-7 shadow-[0_18px_50px_rgba(37,33,31,0.08)] sm:p-9">
          {/* Subtle decorative orange rays in top-right matching mockup */}
          <svg
            aria-hidden="true"
            viewBox="0 0 48 48"
            className="pointer-events-none absolute right-6 top-6 h-10 w-10 text-[#F97316]"
            fill="none"
          >
            <path d="M14 26L22 8" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" />
            <path d="M24 30L39 18" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" />
            <path d="M28 40L44 38" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" />
          </svg>

          {/* Soft bottom cream accent wave (no bike/scooter icon) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#F97316]/8 to-transparent"
          />

          <div className="relative z-10">
            <div className="mb-6 pr-10">
              <h1 className="text-3xl font-extrabold tracking-tight text-[#25211F] sm:text-[34px]">
                Welcome Back!
              </h1>
              <p className="mt-1.5 text-sm text-[#25211F]/65">
                Log in to continue your food journey
              </p>
            </div>

            {mode === "phone" ? (
              <div className="space-y-4">
                <PhoneOtpForm
                  purpose="login"
                  submitLabel="Continue →"
                  phoneOtpEnabled={authConfig?.phone_otp_enabled ?? null}
                  onSuccess={handleAuthSuccess}
                />

                <div className="relative py-1">
                  <div className="absolute inset-0 flex items-center" aria-hidden="true">
                    <div className="w-full border-t border-[#25211F]/12" />
                  </div>
                  <div className="relative flex justify-center">
                    <span className="bg-white px-3 text-xs font-medium text-[#25211F]/45">
                      or
                    </span>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMode("google");
                      setError(null);
                    }}
                    className="flex w-full items-center justify-center gap-2.5 rounded-full border border-[#25211F]/15 bg-white px-4 py-3 text-sm font-semibold text-[#25211F] transition hover:border-[#F97316]/40 hover:bg-[#FFFBF7]"
                  >
                    <GoogleIcon className="h-4 w-4" />
                    Continue with Google
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMode("email");
                      setError(null);
                    }}
                    className="flex w-full items-center justify-center gap-2.5 rounded-full border border-[#25211F]/15 bg-white px-4 py-3 text-sm font-semibold text-[#25211F] transition hover:border-[#F97316]/40 hover:bg-[#FFFBF7]"
                  >
                    <Mail className="h-4 w-4 text-[#25211F]/70" />
                    Continue with Email
                  </button>
                </div>
              </div>
            ) : mode === "google" ? (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => {
                    setMode("phone");
                    setError(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#25211F]/65 transition hover:text-[#F97316]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to mobile login
                </button>
                <GoogleSignInPanel
                  mode="login"
                  googleEnabled={authConfig?.google_enabled ?? null}
                  googleClientId={authConfig?.google_client_id ?? null}
                  onSuccess={handleAuthSuccess}
                />
              </div>
            ) : (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => {
                    setMode("phone");
                    setError(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#25211F]/65 transition hover:text-[#F97316]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to mobile login
                </button>

                {locationState?.registered && !error ? (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
                  >
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    <span>Account created! Sign in with your email and 6-digit password.</span>
                  </div>
                ) : null}

                {error ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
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
                    className="mt-2 w-full rounded-full bg-[#F97316] py-3 text-base font-bold text-white shadow-md shadow-[#F97316]/25 transition hover:bg-[#EA580C]"
                    disabled={isSubmitting}
                  >
                    {isSubmitting ? "Signing in..." : "Sign In"}
                  </Button>
                </form>
              </div>
            )}

            <p className="mt-6 text-center text-sm text-[#25211F]/65">
              New to Twiggy Genie?{" "}
              <Link
                to="/register"
                className="font-bold text-[#F97316] transition hover:text-[#EA580C] hover:underline"
              >
                Create an account
              </Link>
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
