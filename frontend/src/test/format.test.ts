import { describe, expect, it } from "vitest";

import { formatCountdown, formatPaiseToINR, formatReasonLabel } from "../lib/format";

describe("format utilities", () => {
  it("formats integer paise without float drift", () => {
    expect(formatPaiseToINR(0)).toBe("₹0");
    expect(formatPaiseToINR(34300)).toBe("₹343");
    expect(formatPaiseToINR(200050)).toBe("₹2,000.50");
    expect(formatPaiseToINR(1999)).toBe("₹19.99");
    expect(formatPaiseToINR(-5000)).toBe("-₹50");
  });

  it("formats countdown seconds as MM:SS", () => {
    expect(formatCountdown(300)).toBe("05:00");
    expect(formatCountdown(65)).toBe("01:05");
    expect(formatCountdown(-5)).toBe("00:00");
  });

  it("maps safety error codes to readable labels", () => {
    expect(formatReasonLabel("ALLERGEN_VIOLATION")).toBe("Contains Allergen");
    expect(formatReasonLabel("RESTAURANT_CLOSED")).toBe("Restaurant Closed");
    expect(formatReasonLabel("ALLERGEN_UNVERIFIED")).toBe("Unverified Allergens");
  });
});
