import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Info, RefreshCw, ShieldCheck, Smartphone } from "lucide-react";

import { useAuth } from "../../contexts/AuthContext";
import { ApiError } from "../../lib/apiClient";
import type { DietType } from "../../types/api";
import { Button } from "../common/Button";

interface PhoneOtpFormProps {
  purpose: "login" | "register";
  phoneOtpEnabled: boolean | null;
  onSuccess: () => void;
  submitLabel?: string;
  registrationProfile?: {
    full_name: string;
    email?: string | null;
    diet: DietType;
    allergens: string[];
    city: string;
    budget: number | null;
    delivery_address: string | null;
  };
}

const INDIA_MOBILE_RE = /^[6-9]\d{9}$/;

export function PhoneOtpForm({
  purpose,
  phoneOtpEnabled,
  onSuccess,
  submitLabel,
  registrationProfile,
}: PhoneOtpFormProps) {
  const { sendOtp, verifyOtp } = useAuth();

  const [digits, setDigits] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [maskedPhone, setMaskedPhone] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleDigitsChange = (raw: string) => {
    const cleaned = raw.replace(/\D/g, "").slice(0, 10);
    setDigits(cleaned);
    if (error) setError(null);
  };

  const handleSendOtp = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    setNotice(null);

    if (!INDIA_MOBILE_RE.test(digits)) {
      setError("Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.");
      return;
    }
    if (purpose === "register" && !registrationProfile?.full_name.trim()) {
      setError("Please enter your full name above before requesting an OTP.");
      return;
    }

    setIsBusy(true);
    try {
      const res = await sendOtp(`+91${digits}`, purpose);
      setMaskedPhone(res.phone_masked);
      setCooldown(res.resend_after_seconds);
      setStep("otp");
      setDevOtp(res.dev_otp ?? null);
      setNotice(
        res.dev_otp
          ? `Real-time OTP generated for ${res.phone_masked} (local dev mode — no SMS sent).`
          : `Verification code sent to ${res.phone_masked}.`
      );
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "OTP_COOLDOWN" && typeof err.details.retry_after_seconds === "number") {
          setCooldown(err.details.retry_after_seconds);
        }
        setError(err.message);
      } else {
        setError("Could not send OTP right now. Please try again.");
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!/^\d{6}$/.test(otp.trim())) {
      setError("Enter the 6-digit verification code sent to your mobile number.");
      return;
    }

    setIsBusy(true);
    try {
      await verifyOtp({
        phone_number: `+91${digits}`,
        otp: otp.trim(),
        purpose,
        ...(purpose === "register" && registrationProfile
          ? {
              full_name: registrationProfile.full_name.trim(),
              email: registrationProfile.email?.trim() || null,
              diet: registrationProfile.diet,
              allergens: registrationProfile.allergens,
              city: registrationProfile.city,
              budget: registrationProfile.budget,
              delivery_address: registrationProfile.delivery_address,
            }
          : {}),
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "OTP verification failed.");
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {phoneOtpEnabled === false ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border border-magic-border bg-magic-soft px-4 py-3 text-xs leading-relaxed text-ink-800"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-magic-dark" />
          <div>
            <p className="font-bold text-ink-900">SMS OTP requires Twilio configuration</p>
            <p className="mt-0.5 text-ink-700">
              Twilio credentials are not set on the server yet, so OTP delivery is disabled by
              default (fail-closed). Configure <code className="font-semibold">SMS_PROVIDER=twilio</code>{" "}
              and Twilio keys in <code className="font-semibold">.env</code> to enable live SMS.
            </p>
          </div>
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

      {notice ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      ) : null}

      {devOtp && step === "otp" ? (
        <div
          role="note"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          <div>
            <p className="font-bold uppercase tracking-wide text-amber-800">
              Local Dev OTP Generated
            </p>
            <p className="mt-0.5 text-lg font-extrabold tracking-[0.25em] text-ink tabular-nums">
              {devOtp}
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setOtp(devOtp)}
          >
            Auto-fill
          </Button>
        </div>
      ) : null}

      {step === "phone" ? (
        <form onSubmit={handleSendOtp} className="space-y-4">
          <div>
            <label
              htmlFor={`phone-${purpose}`}
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-600"
            >
              Mobile Number (India)
            </label>
            <div className="flex overflow-hidden rounded-xl border border-ink-200 bg-cream/50 focus-within:border-brand-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-brand-200">
              <span className="flex items-center gap-1.5 border-r border-ink-200 bg-ink-50 px-3.5 text-sm font-bold text-ink-800">
                <span aria-hidden="true">🇮🇳</span>
                +91
              </span>
              <div className="relative flex-1">
                <Smartphone className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-ink-400" />
                <input
                  id={`phone-${purpose}`}
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  placeholder="9876543210"
                  value={digits}
                  onChange={(e) => handleDigitsChange(e.target.value)}
                  className="w-full bg-transparent py-2.5 pl-9 pr-3.5 text-sm font-medium tracking-wide text-ink-900 focus:outline-none"
                />
              </div>
            </div>
            <p className="mt-1.5 text-[11px] text-ink-500">
              {purpose === "login"
                ? "New or existing +91 number — we'll sign you in or create your account after OTP verification."
                : "We'll send a 6-digit one-time verification code via SMS."}
            </p>
          </div>

          <Button
            type="submit"
            size="lg"
            className="w-full rounded-full bg-[#FACC15] py-3 text-base font-bold text-[#25211F] shadow-md shadow-[#EAB308]/25 transition hover:bg-[#EAB308]"
            disabled={isBusy || digits.length !== 10}
          >
            {isBusy ? "Sending OTP..." : submitLabel || "Send OTP"}
          </Button>
        </form>
      ) : (
        <form onSubmit={handleVerifyOtp} className="space-y-4">
          <div className="flex items-center justify-between rounded-xl border border-ink-200 bg-cream/70 px-3.5 py-2.5 text-xs">
            <span className="flex items-center gap-1.5 font-semibold text-ink-800">
              <ShieldCheck className="h-4 w-4 text-brand-500" />
              {maskedPhone || `+91 ${digits}`}
            </span>
            <button
              type="button"
              onClick={() => {
                setStep("phone");
                setOtp("");
                setError(null);
                setNotice(null);
              }}
              className="font-semibold text-brand-600 hover:underline"
            >
              Change
            </button>
          </div>

          <div>
            <label
              htmlFor={`otp-${purpose}`}
              className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-ink-600"
            >
              6-Digit OTP
            </label>
            <input
              id={`otp-${purpose}`}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="••••••"
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="w-full rounded-xl border border-ink-200 bg-cream/50 px-4 py-3 text-center text-lg font-extrabold tracking-[0.5em] text-ink-900 transition focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-200"
            />
          </div>

          <Button
            type="submit"
            size="lg"
            className="w-full py-3 text-base shadow-lg shadow-brand-500/25"
            disabled={isBusy || otp.length !== 6}
          >
            {isBusy ? "Verifying..." : "Verify & Continue"}
          </Button>

          <div className="flex items-center justify-between text-xs text-ink-600">
            <span>Didn&apos;t receive the code?</span>
            <button
              type="button"
              disabled={cooldown > 0 || isBusy}
              onClick={() => void handleSendOtp()}
              className="inline-flex items-center gap-1 font-semibold text-brand-600 transition hover:underline disabled:cursor-not-allowed disabled:text-ink-400"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend OTP"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
