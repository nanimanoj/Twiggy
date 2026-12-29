import { useEffect, useRef, useState } from "react";
import { AlertCircle, Info, Loader2, ShieldCheck } from "lucide-react";

import { useAuth } from "../../contexts/AuthContext";
import { ApiError } from "../../lib/apiClient";
import type { DietType } from "../../types/api";

interface GoogleSignInPanelProps {
  googleEnabled: boolean | null;
  googleClientId: string | null;
  onSuccess: () => void;
  mode: "login" | "register";
  registrationProfile?: {
    diet: DietType;
    allergens: string[];
    city: string;
    budget: number | null;
    delivery_address: string | null;
  };
}

interface GoogleAccountsId {
  initialize: (options: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: Record<string, string | number>
  ) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
      };
    };
  }
}

const GSI_SCRIPT_ID = "google-identity-services-sdk";

export function GoogleSignInPanel({
  googleEnabled,
  googleClientId,
  onSuccess,
  mode,
  registrationProfile,
}: GoogleSignInPanelProps) {
  const { signInWithGoogle } = useAuth();
  const buttonContainerRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isSdkReady, setIsSdkReady] = useState(() => Boolean(window.google?.accounts?.id));

  const effectiveClientId =
    googleClientId || (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || "";
  const isConfigLoading = googleEnabled === null && !effectiveClientId;
  const canRenderButton = Boolean(effectiveClientId) && googleEnabled !== false;

  useEffect(() => {
    if (!canRenderButton || !buttonContainerRef.current) return;

    const initButton = () => {
      const idApi = window.google?.accounts?.id;
      if (!idApi || !buttonContainerRef.current) return;

      idApi.initialize({
        client_id: effectiveClientId,
        callback: async (response) => {
          const credential = response?.credential;
          if (!credential) {
            setError("Google did not return a valid ID token. Please try again.");
            return;
          }
          setError(null);
          setIsVerifying(true);
          try {
            await signInWithGoogle({
              id_token: credential,
              ...(mode === "register" && registrationProfile ? registrationProfile : {}),
            });
            onSuccess();
          } catch (err) {
            setError(
              err instanceof ApiError
                ? err.message
                : "Could not verify your Google account. Please try again."
            );
          } finally {
            setIsVerifying(false);
          }
        },
      });

      buttonContainerRef.current.innerHTML = "";
      idApi.renderButton(buttonContainerRef.current, {
        theme: "outline",
        size: "large",
        shape: "pill",
        text: mode === "register" ? "signup_with" : "signin_with",
        width: 320,
      });
      setIsSdkReady(true);
    };

    const handleScriptError = () => {
      setError("Could not load Google Identity Services. Please check your connection.");
    };

    if (window.google?.accounts?.id) {
      initButton();
      return;
    }

    const existing = document.getElementById(GSI_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener("load", initButton, { once: true });
      existing.addEventListener("error", handleScriptError, { once: true });
      return () => {
        existing.removeEventListener("load", initButton);
        existing.removeEventListener("error", handleScriptError);
      };
    }

    const script = document.createElement("script");
    script.id = GSI_SCRIPT_ID;
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = initButton;
    script.onerror = handleScriptError;
    document.head.appendChild(script);
  }, [canRenderButton, effectiveClientId, mode, onSuccess, registrationProfile, signInWithGoogle]);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-ink-200/80 bg-cream/60 p-5 text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-ink-200 bg-white shadow-sm">
          <svg viewBox="0 0 24 24" aria-hidden="true" className="h-6 w-6">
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
        </div>

        <h3 className="text-sm font-bold text-ink-900">
          {mode === "register" ? "Sign up with Google" : "Continue with Google"}
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-ink-600">
          Uses the official Google Identity Services flow. Your Google ID token is verified
          cryptographically on the backend — we never trust client-side profile data.
        </p>

        {canRenderButton ? (
          <div className="mt-5 flex flex-col items-center gap-2">
            {!isSdkReady && !error ? (
              <div
                role="status"
                className="flex h-[44px] w-[320px] max-w-full items-center justify-center gap-2 rounded-full border border-ink-200 bg-white text-xs font-medium text-ink-600"
              >
                <Loader2 className="h-4 w-4 animate-spin text-brand-500" />
                Loading Google Sign-In...
              </div>
            ) : null}
            <div
              ref={buttonContainerRef}
              className={
                isSdkReady ? "min-h-[44px]" : "pointer-events-none h-0 overflow-hidden opacity-0"
              }
            />
            {isVerifying ? (
              <p className="text-xs font-semibold text-brand-600">Verifying Google ID token...</p>
            ) : null}
          </div>
        ) : isConfigLoading ? (
          <div
            role="status"
            className="mt-5 flex items-center justify-center gap-2 rounded-2xl border border-ink-200/80 bg-white px-4 py-3 text-xs font-medium text-ink-600"
          >
            <Loader2 className="h-4 w-4 animate-spin text-brand-500" />
            Checking Google Sign-In availability...
          </div>
        ) : (
          <div
            role="status"
            className="mt-4 flex items-start gap-2.5 rounded-2xl border border-magic-border bg-magic-soft px-4 py-3 text-left text-xs leading-relaxed text-ink-800"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-magic-dark" />
            <div>
              <p className="font-bold text-ink-900">Google OAuth Client ID not configured</p>
              <p className="mt-0.5 text-ink-700">
                Set <code className="font-semibold">GOOGLE_CLIENT_ID</code> in the backend{" "}
                <code className="font-semibold">.env</code> to activate official Google Sign-In.
                Existing Email &amp; Password authentication continues to work normally.
              </p>
            </div>
          </div>
        )}
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      ) : null}

      <p className="flex items-center justify-center gap-1.5 text-[11px] text-ink-500">
        <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
        Verified accounts automatically link by Google&apos;s immutable subject ID.
      </p>
    </div>
  );
}
