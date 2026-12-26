import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CartProvider } from "../contexts/CartContext";
import { ToastProvider } from "../contexts/ToastContext";
import { AuthProvider } from "../contexts/AuthContext";
import { PaymentPage } from "../pages/PaymentPage";
import { ApiError } from "../lib/apiClient";
import type { PreviewOrderResponse } from "../types/api";

const apiRequestMock = vi.fn();
vi.mock("../lib/apiClient", async () => {
  const actual = await vi.importActual<typeof import("../lib/apiClient")>("../lib/apiClient");
  return {
    ...actual,
    apiRequest: (...args: unknown[]) => apiRequestMock(...args),
  };
});

const SAMPLE_PREVIEW: PreviewOrderResponse = {
  confirmation_id: "conf-test-123",
  expires_at: new Date(Date.now() + 300_000).toISOString(),
  expires_in_seconds: 300,
  restaurant: {
    id: "R001",
    name: "Royal Corner 4",
    city: "Hyderabad",
    estimated_delivery_mins: 35,
  },
  delivery_city: "Hyderabad",
  delivery_address: "Banjara Hills, Hyderabad",
  items: [
    {
      dish_id: "D0001",
      name: "Paneer Biryani",
      veg_type: "veg",
      jain_friendly: false,
      allergens: ["dairy"],
      quantity: 2,
      unit_price_paise: 34300,
      unit_price_rupees: 343,
      line_total_paise: 68600,
      line_total_rupees: 686,
    },
  ],
  pricing: {
    subtotal_paise: 68600,
    subtotal_rupees: 686,
    tax_rate_percent: 0,
    tax_paise: 0,
    tax_rupees: 0,
    delivery_fee_paise: 3000,
    delivery_fee_rupees: 30,
    grand_total_paise: 71600,
    grand_total_rupees: 716,
    requires_high_value_confirmation: false,
  },
  budget: {
    limit_paise: 200000,
    limit_rupees: 2000,
    remaining_paise: 128400,
    remaining_rupees: 1284,
    overage_paise: 0,
    overage_rupees: 0,
    within_budget: true,
    requires_high_value_confirmation: false,
  },
  within_budget: true,
  requires_high_value_confirmation: false,
  message: "Review your order.",
};

function renderPayment() {
  return render(
    <ToastProvider>
      <AuthProvider>
        <CartProvider>
          <MemoryRouter
            initialEntries={[
              {
                pathname: "/payment",
                state: {
                  preview: SAMPLE_PREVIEW,
                  confirmHighValue: false,
                  deliveryAddress: "Banjara Hills, Hyderabad",
                },
              },
            ]}
          >
            <Routes>
              <Route path="/payment" element={<PaymentPage />} />
              <Route path="/orders/:orderId/track" element={<div>Tracking View</div>} />
            </Routes>
          </MemoryRouter>
        </CartProvider>
      </AuthProvider>
    </ToastProvider>
  );
}

describe("PaymentPage", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    delete window.Razorpay;
  });

  it("renders summary, subtotal, delivery fee, tax, methods, and Secure Pay CTA", () => {
    renderPayment();

    expect(screen.getByText("Secure Payment")).toBeInTheDocument();
    expect(screen.getByText("Paneer Biryani")).toBeInTheDocument();
    expect(screen.getByText("Item Subtotal")).toBeInTheDocument();
    expect(screen.getByText("Delivery Fee")).toBeInTheDocument();
    expect(screen.getByText(/Tax \(0%\)/)).toBeInTheDocument();
    expect(screen.getByText("UPI")).toBeInTheDocument();
    expect(screen.getByText("Credit & Debit Cards")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Secure Pay ₹716/i })).toBeInTheDocument();
  });

  it("shows clear alert when backend returns 503 PAYMENT_NOT_CONFIGURED", async () => {
    const user = userEvent.setup();
    apiRequestMock.mockRejectedValueOnce(
      new ApiError(503, "PAYMENT_NOT_CONFIGURED", "Razorpay Test Mode keys are not configured.")
    );
    renderPayment();

    await user.click(screen.getByRole("button", { name: /Secure Pay ₹716/i }));

    await waitFor(() => {
      expect(screen.getByText("Payment Gateway Not Configured")).toBeInTheDocument();
    });
  });

  it("verifies captured payment via backend and navigates to tracking page", async () => {
    const user = userEvent.setup();
    apiRequestMock.mockImplementation((path: string) => {
      if (path === "/api/payments/create-order") {
        return Promise.resolve({
          payment_id: "pay-rec-1",
          razorpay_order_id: "order_rzp_1",
          razorpay_key_id: "rzp_test_mock",
          amount_paise: 71600,
          amount_rupees: 716,
          currency: "INR",
          status: "created",
          high_value_confirmed: false,
          confirmation_id: "conf-test-123",
          prefill: { name: "Demo", email: "demo@twiggygenie.com" },
        });
      }
      if (path === "/api/payments/verify") {
        return Promise.resolve({
          payment_id: "pay-rec-1",
          status: "paid",
          method: "upi",
          idempotent_replay: false,
          order: { order_id: "ord-999", order_number: "TG-20261223-PAY1" },
        });
      }
      return Promise.resolve({});
    });

    window.Razorpay = class MockRazorpay {
      private opts: Record<string, unknown>;
      constructor(opts: Record<string, unknown>) {
        this.opts = opts;
      }
      on() {}
      open() {
        const handler = this.opts.handler as (resp: Record<string, string>) => void;
        handler({
          razorpay_order_id: "order_rzp_1",
          razorpay_payment_id: "pay_rzp_1",
          razorpay_signature: "sig_valid",
        });
      }
    };

    renderPayment();
    await user.click(screen.getByRole("button", { name: /Secure Pay ₹716/i }));

    await waitFor(() => {
      expect(screen.getByText("Tracking View")).toBeInTheDocument();
    });
  });

  it("handles cancelled checkout gracefully without placing an order", async () => {
    const user = userEvent.setup();
    apiRequestMock.mockImplementation((path: string) => {
      if (path === "/api/payments/create-order") {
        return Promise.resolve({
          payment_id: "pay-rec-2",
          razorpay_order_id: "order_rzp_2",
          razorpay_key_id: "rzp_test_mock",
          amount_paise: 71600,
          amount_rupees: 716,
          currency: "INR",
          status: "created",
          high_value_confirmed: false,
          confirmation_id: "conf-test-123",
          prefill: { name: "Demo", email: "demo@twiggygenie.com" },
        });
      }
      return Promise.resolve({ status: "cancelled" });
    });

    window.Razorpay = class MockRazorpay {
      private opts: Record<string, unknown>;
      constructor(opts: Record<string, unknown>) {
        this.opts = opts;
      }
      on() {}
      open() {
        const modal = this.opts.modal as { ondismiss: () => void };
        modal.ondismiss();
      }
    };

    renderPayment();
    await user.click(screen.getByRole("button", { name: /Secure Pay ₹716/i }));

    await waitFor(() => {
      expect(screen.getByText("Payment Cancelled")).toBeInTheDocument();
    });
  });
});
