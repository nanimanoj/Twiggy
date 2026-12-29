import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "../contexts/AuthContext";
import { LoginPage } from "../pages/LoginPage";

describe("LoginPage multi-method authentication", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("shows Mobile OTP tab with +91 validation and disabled Twilio notice", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          google_enabled: false,
          google_client_id: null,
          phone_otp_enabled: false,
          otp_expiry_seconds: 300,
          otp_resend_cooldown_seconds: 60,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    render(
      <MemoryRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </MemoryRouter>
    );

    expect(await screen.findByText(/SMS OTP requires Twilio configuration/i)).toBeInTheDocument();
    expect(screen.getByText("+91")).toBeInTheDocument();
    const phoneInput = screen.getByLabelText(/Mobile Number/i);
    expect(phoneInput).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Continue →/i })).toBeDisabled();

    await user.type(phoneInput, "9876543210");
    expect(screen.getByRole("button", { name: /Continue →/i })).toBeEnabled();
  });

  it("shows Google Sign-In tab with honest unconfigured notice when client ID is absent", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          google_enabled: false,
          google_client_id: null,
          phone_otp_enabled: false,
          otp_expiry_seconds: 300,
          otp_resend_cooldown_seconds: 60,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    render(
      <MemoryRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: /Continue with Google/i }));

    expect(await screen.findByText(/Google OAuth Client ID not configured/i)).toBeInTheDocument();
  });

  it("shows loading state instead of unconfigured notice while auth config is pending", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => {}));

    render(
      <MemoryRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: /Continue with Google/i }));

    expect(
      screen.getByText(/Loading Google Sign-In|Checking Google Sign-In availability/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/Google OAuth Client ID not configured/i)).not.toBeInTheDocument();
  });
});
