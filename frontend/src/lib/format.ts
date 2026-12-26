/** Formatting helpers — all currency display derives from integer paise (no float math). */

export function formatPaiseToINR(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const formattedRupees = rupees.toLocaleString("en-IN");
  const suffix = rem === 0 ? "" : `.${String(rem).padStart(2, "0")}`;
  return `${negative ? "-" : ""}₹${formattedRupees}${suffix}`;
}

export function formatCountdown(secondsRemaining: number): string {
  const s = Math.max(0, Math.floor(secondsRemaining));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatReasonLabel(code: string): string {
  switch (code) {
    case "RESTAURANT_CLOSED":
      return "Restaurant Closed";
    case "DISH_UNAVAILABLE":
      return "Currently Unavailable";
    case "DIETARY_VIOLATION":
      return "Diet Mismatch";
    case "ALLERGEN_VIOLATION":
      return "Contains Allergen";
    case "ALLERGEN_UNVERIFIED":
      return "Unverified Allergens";
    case "BUDGET_EXCEEDED":
      return "Over Budget";
    default:
      return code.replace(/_/g, " ");
  }
}
