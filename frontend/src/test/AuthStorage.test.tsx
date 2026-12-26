import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  TOKEN_STORAGE_KEY,
  apiRequest,
  getStoredToken,
  setStoredToken,
  setUnauthorizedHandler,
} from "../lib/apiClient";

describe("apiClient token storage", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    setUnauthorizedHandler(null);
    vi.restoreAllMocks();
  });

  it("stores JWT in sessionStorage only (never localStorage)", () => {
    setStoredToken("jwt-test-token");
    expect(sessionStorage.getItem(TOKEN_STORAGE_KEY)).toBe("jwt-test-token");
    expect(localStorage.getItem(TOKEN_STORAGE_KEY)).toBeNull();
    expect(getStoredToken()).toBe("jwt-test-token");
  });

  it("clears token and invokes unauthorized handler on 401 TOKEN_EXPIRED", async () => {
    setStoredToken("expired-token");
    const onUnauth = vi.fn();
    setUnauthorizedHandler(onUnauth);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: "TOKEN_EXPIRED", message: "Bearer token has expired.", details: {} },
        }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      )
    );

    await expect(apiRequest("/api/auth/me")).rejects.toThrow("Bearer token has expired.");
    expect(getStoredToken()).toBeNull();
    expect(onUnauth).toHaveBeenCalledTimes(1);
  });
});
