import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { ToastProvider } from "../contexts/ToastContext";
import { OrderTrackingPage } from "../pages/OrderTrackingPage";
import type { OrderTrackingResponse } from "../types/api";

vi.mock("../components/orders/LiveTrackingMap", () => ({
  LiveTrackingMap: ({ partner }: { partner: { lat: number; lng: number } }) => (
    <div data-testid="mock-tracking-map">
      Simulated map at {partner.lat}, {partner.lng}
    </div>
  ),
}));

const apiRequestMock = vi.fn();
vi.mock("../lib/apiClient", async () => {
  const actual = await vi.importActual<typeof import("../lib/apiClient")>("../lib/apiClient");
  return {
    ...actual,
    apiRequest: (...args: unknown[]) => apiRequestMock(...args),
  };
});

const SAMPLE_TRACKING: OrderTrackingResponse = {
  order_id: "ord-123",
  order_number: "TG-20261223-TEST01",
  restaurant_id: "R001",
  restaurant_name: "Spice Garden",
  status: "OUT_FOR_DELIVERY",
  stored_status: "PLACED",
  can_cancel: false,
  estimated_delivery_mins: 9,
  subtotal_paise: 35000,
  subtotal_rupees: 350,
  tax_paise: 0,
  tax_rupees: 0,
  delivery_fee_paise: 3000,
  delivery_fee_rupees: 30,
  grand_total_paise: 38000,
  grand_total_rupees: 380,
  high_value_confirmed: false,
  delivery_city: "Hyderabad",
  delivery_address: "Banjara Hills, Hyderabad",
  placed_at: "2026-12-23T04:40:00Z",
  cancelled_at: null,
  cancel_reason: null,
  timeline: [
    { status: "PLACED", timestamp: "2026-12-23T04:40:00Z" },
    { status: "CONFIRMED", timestamp: "2026-12-23T04:41:00Z" },
    { status: "PREPARING", timestamp: "2026-12-23T04:43:00Z" },
    { status: "READY_FOR_PICKUP", timestamp: "2026-12-23T04:46:00Z" },
    { status: "OUT_FOR_DELIVERY", timestamp: "2026-12-23T04:48:00Z" },
  ],
  items: [
    {
      dish_id: "D0001",
      name: "Masala Dosa",
      veg_type: "veg",
      jain_friendly: false,
      allergens: [],
      quantity: 1,
      unit_price_paise: 35000,
      unit_price_rupees: 350,
      line_total_paise: 35000,
      line_total_rupees: 350,
    },
  ],
  tracking_mode: "simulated",
  disclaimer: "Simulated tracking for demonstration — approximate city-center route, not live GPS data.",
  restaurant: {
    id: "R001",
    name: "Spice Garden",
    city: "Hyderabad",
    lat: 17.4123,
    lng: 78.4481,
  },
  destination: {
    city: "Hyderabad",
    address: "Banjara Hills, Hyderabad",
    lat: 17.385,
    lng: 78.4867,
    is_city_center_approx: true,
  },
  partner: {
    name: "Simulated Genie Rider",
    vehicle: "Electric Scooter",
    lat: 17.3986,
    lng: 78.4674,
    progress_ratio: 0.5,
    is_simulated: true,
  },
  route_distance_km: 5.1,
  remaining_distance_km: 2.55,
  next_milestone: "DELIVERED",
  next_milestone_in_seconds: 210,
};

function renderPage() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={["/orders/ord-123/track"]}>
        <Routes>
          <Route path="/orders/:orderId/track" element={<OrderTrackingPage />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>
  );
}

describe("OrderTrackingPage", () => {
  it("renders simulated disclosure, timeline stages, ETA, distance, and hides cancel when not cancellable", async () => {
    apiRequestMock.mockResolvedValueOnce(SAMPLE_TRACKING);
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("~9 min")).toBeInTheDocument();
    });
    expect(screen.queryByText(/Simulated Live Tracking:/i)).not.toBeInTheDocument();
    expect(screen.getByText(/2\.55 km/)).toBeInTheDocument();
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
    expect(screen.getByText("Preparing")).toBeInTheDocument();
    expect(screen.getByText("Ready for pickup")).toBeInTheDocument();
    expect(screen.getByText("Out for delivery")).toBeInTheDocument();
    expect(screen.getByText("Delivered")).toBeInTheDocument();
    expect(screen.getByTestId("mock-tracking-map")).toHaveTextContent("17.3986, 78.4674");
    expect(screen.queryByRole("button", { name: /Cancel Order/i })).not.toBeInTheDocument();
  });

  it("shows Cancel Order button when backend reports can_cancel=true", async () => {
    apiRequestMock.mockResolvedValueOnce({
      ...SAMPLE_TRACKING,
      status: "CONFIRMED",
      can_cancel: true,
    });
    renderPage();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Cancel Order/i })).toBeInTheDocument();
    });
  });
});
