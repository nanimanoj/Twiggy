import { Mail, Smartphone } from "lucide-react";

export type AuthMethod = "email" | "phone" | "google";

interface AuthMethodTabsProps {
  value: AuthMethod;
  onChange: (method: AuthMethod) => void;
  methods?: AuthMethod[];
}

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

const TABS: Array<{ id: AuthMethod; label: string }> = [
  { id: "email", label: "Email" },
  { id: "phone", label: "Mobile OTP" },
  { id: "google", label: "Google" },
];

export function AuthMethodTabs({ value, onChange, methods }: AuthMethodTabsProps) {
  const visibleTabs = methods
    ? TABS.filter((t) => methods.includes(t.id))
    : TABS;
  return (
    <div
      role="tablist"
      aria-label="Authentication method"
      className={`mb-6 grid gap-1.5 rounded-2xl border border-ink-200/80 bg-cream p-1 ${
        visibleTabs.length === 2 ? "grid-cols-2" : "grid-cols-3"
      }`}
    >
      {visibleTabs.map((tab) => {
        const active = value === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-bold transition sm:text-sm ${
              active
                ? "bg-white text-ink-900 shadow-sm ring-1 ring-ink-200/80"
                : "text-ink-600 hover:bg-white/60 hover:text-ink-900"
            }`}
          >
            {tab.id === "email" ? (
              <Mail className={`h-4 w-4 ${active ? "text-brand-500" : "text-ink-400"}`} />
            ) : tab.id === "phone" ? (
              <Smartphone className={`h-4 w-4 ${active ? "text-brand-500" : "text-ink-400"}`} />
            ) : (
              <GoogleIcon className="h-4 w-4" />
            )}
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}
