import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "../contexts/AuthContext";
import { TOKEN_STORAGE_KEY } from "../lib/apiClient";
import { LoginPage } from "../pages/LoginPage";

describe("LoginPage", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders matching split-screen branding, toggles password visibility, and signs in with redirect", async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).includes("/api/auth/config")) {
        return new Response(
          JSON.stringify({
            google_enabled: false,
            google_client_id: null,
            phone_otp_enabled: false,
            otp_expiry_seconds: 300,
            otp_resend_cooldown_seconds: 60,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          token: "login-jwt-token",
          token_type: "bearer",
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
          user: {
            id: "user-1",
            email: "aarav@example.com",
            full_name: "Aarav Sharma",
            is_eval_user: false,
            is_active: true,
            created_at: new Date().toISOString(),
            profile: {
              diet: "veg",
              allergens: [],
              city: "Bengaluru",
              budget_paise: 50000,
              budget_rupees: 500,
              delivery_address: null,
              updated_at: new Date().toISOString(),
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    render(
      <MemoryRouter initialEntries={[{ pathname: "/login", state: { from: "/orders" } }]}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/orders" element={<div>Orders Destination</div>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    expect(screen.getByText("Your cravings. Your rules. Your Genie.")).toBeInTheDocument();
    expect(screen.getByText("Welcome Back!")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Continue with Email/i }));

    const passwordInput = screen.getByLabelText(/^Password$/i);
    expect(passwordInput).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: /Show password/i }));
    expect(passwordInput).toHaveAttribute("type", "text");

    await user.type(screen.getByLabelText(/^Email$/i), "aarav@example.com");
    await user.type(passwordInput, "StrongPassword123");
    await user.click(screen.getByRole("button", { name: /^Sign In$/i }));

    const loginCall = fetchSpy.mock.calls.find(([url]) =>
      String(url).match(/\/api\/auth\/login$/)
    );
    expect(loginCall).toBeDefined();
    const [, init] = loginCall!;
    expect(JSON.parse(String(init?.body))).toEqual({
      email: "aarav@example.com",
      password: "StrongPassword123",
    });
    expect(sessionStorage.getItem(TOKEN_STORAGE_KEY)).toBe("login-jwt-token");
    expect(await screen.findByText("Orders Destination")).toBeInTheDocument();
  });

  it("displays alert banner on invalid credentials", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).includes("/api/auth/config")) {
        return new Response(
          JSON.stringify({
            google_enabled: false,
            google_client_id: null,
            phone_otp_enabled: false,
            otp_expiry_seconds: 300,
            otp_resend_cooldown_seconds: 60,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          error: {
            code: "INVALID_CREDENTIALS",
            message: "Invalid email or password.",
            details: {},
          },
        }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: /Continue with Email/i }));
    await user.type(screen.getByLabelText(/^Email$/i), "wrong@example.com");
    await user.type(screen.getByLabelText(/^Password$/i), "WrongPassword");
    await user.click(screen.getByRole("button", { name: /^Sign In$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password.");
  });
});
