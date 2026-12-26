import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "../contexts/AuthContext";
import { CartProvider } from "../contexts/CartContext";
import { ToastProvider } from "../contexts/ToastContext";
import { ChatPage } from "../pages/ChatPage";

describe("ChatPage", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it("shows graceful banner when backend returns 503 LLM_NOT_CONFIGURED", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/chat/sessions")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.endsWith("/api/chat")) {
        return new Response(
          JSON.stringify({
            error: {
              code: "LLM_NOT_CONFIGURED",
              message: "GEMINI_API_KEY is not configured.",
              details: {},
            },
          }),
          { status: 503 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider>
            <CartProvider>
              <ChatPage />
            </CartProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>
    );

    await user.type(
      screen.getByPlaceholderText(/Ask Twiggy/i),
      "Show me veg biryani"
    );
    await user.click(screen.getByRole("button", { name: /Send/i }));

    expect(await screen.findByText(/AI Provider Not Configured/i)).toBeInTheDocument();
    expect(screen.getByText(/GEMINI_API_KEY is not configured/i)).toBeInTheDocument();
  });
});
