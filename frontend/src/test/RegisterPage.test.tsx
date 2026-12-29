import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "../contexts/AuthContext";
import { TOKEN_STORAGE_KEY } from "../lib/apiClient";
import { RegisterPage } from "../pages/RegisterPage";

describe("RegisterPage", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders split-screen branding and submits simplified registration payload", async () => {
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
          token: "reg-jwt-token",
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
              diet: "nonveg",
              allergens: [],
              city: "Hyderabad",
              budget_paise: null,
              budget_rupees: null,
              delivery_address: null,
              updated_at: new Date().toISOString(),
            },
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      );
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <RegisterPage />
        </AuthProvider>
      </MemoryRouter>
    );

    expect(screen.getByText("Your cravings. Your rules. Your Genie.")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Full Name/i), "Aarav Sharma");
    await user.type(screen.getByLabelText(/^Email$/i), "aarav@example.com");
    await user.type(screen.getByLabelText(/^Password/i), "123456");
    await user.selectOptions(screen.getByLabelText(/City/i), "Hyderabad");

    await user.click(screen.getByRole("button", { name: /Create Account/i }));

    const registerCall = fetchSpy.mock.calls.find(([url]) =>
      String(url).match(/\/api\/auth\/register$/)
    );
    expect(registerCall).toBeDefined();
    const [, init] = registerCall!;
    expect(JSON.parse(String(init?.body))).toEqual({
      full_name: "Aarav Sharma",
      email: "aarav@example.com",
      password: "123456",
      city: "Hyderabad",
      diet: "nonveg",
      allergens: [],
      budget: null,
      delivery_address: null,
    });
    expect(sessionStorage.getItem(TOKEN_STORAGE_KEY)).toBeNull();
  });

  it("displays API error banner cleanly when registration fails", async () => {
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
            code: "EMAIL_ALREADY_EXISTS",
            message: "An account with this email already exists.",
            details: {},
          },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } }
      );
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <RegisterPage />
        </AuthProvider>
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText(/Full Name/i), "Aarav");
    await user.type(screen.getByLabelText(/^Email$/i), "dup@example.com");
    await user.type(screen.getByLabelText(/^Password/i), "123456");
    await user.click(screen.getByRole("button", { name: /Create Account/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "An account with this email already exists."
    );
  });
});
