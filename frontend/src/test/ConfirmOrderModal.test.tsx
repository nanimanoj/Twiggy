import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ConfirmOrderModal } from "../components/orders/ConfirmOrderModal";
import type { PreviewOrderResponse } from "../types/api";

function makePreview(grandTotalPaise: number, highValue: boolean): PreviewOrderResponse {
  return {
    confirmation_id: "conf-token-123",
    expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    expires_in_seconds: 300,
    restaurant: { id: "R001", name: "Chaat Hub 1", city: "Bengaluru", estimated_delivery_mins: 25 },
    delivery_city: "Bengaluru",
    delivery_address: "MG Road",
    items: [
      {
        dish_id: "D0001",
        name: "Mysore Masala Dosa",
        veg_type: "veg",
        jain_friendly: false,
        allergens: [],
        quantity: highValue ? 7 : 1,
        unit_price_paise: 34300,
        unit_price_rupees: 343,
        line_total_paise: grandTotalPaise - 3000,
        line_total_rupees: (grandTotalPaise - 3000) / 100,
      },
    ],
    pricing: {
      subtotal_paise: grandTotalPaise - 3000,
      subtotal_rupees: (grandTotalPaise - 3000) / 100,
      tax_rate_percent: 0,
      tax_paise: 0,
      tax_rupees: 0,
      delivery_fee_paise: 3000,
      delivery_fee_rupees: 30,
      grand_total_paise: grandTotalPaise,
      grand_total_rupees: grandTotalPaise / 100,
      requires_high_value_confirmation: highValue,
    },
    budget: {
      limit_paise: 500000,
      limit_rupees: 5000,
      remaining_paise: 500000 - grandTotalPaise,
      remaining_rupees: (500000 - grandTotalPaise) / 100,
      overage_paise: 0,
      overage_rupees: 0,
      within_budget: true,
      requires_high_value_confirmation: highValue,
    },
    within_budget: true,
    requires_high_value_confirmation: highValue,
    message: "Please confirm.",
  };
}

describe("ConfirmOrderModal", () => {
  it("places standard orders in one explicit confirmation click", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(
      <ConfirmOrderModal
        preview={makePreview(37300, false)}
        open
        isSubmitting={false}
        onClose={vi.fn()}
        onRefreshPreview={vi.fn()}
        onConfirmPlaceOrder={onConfirm}
      />
    );

    await user.click(screen.getByRole("button", { name: /Confirm & Place Order/i }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith({
      confirmationId: "conf-token-123",
      confirmHighValue: false,
      deliveryAddress: "MG Road",
    });
  });

  it("requires two separate confirmations and checkbox for orders above ₹2,000", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(
      <ConfirmOrderModal
        preview={makePreview(243100, true)}
        open
        isSubmitting={false}
        onClose={vi.fn()}
        onRefreshPreview={vi.fn()}
        onConfirmPlaceOrder={onConfirm}
      />
    );

    // Step 1 must NOT call onConfirm yet
    await user.click(screen.getByRole("button", { name: /Continue to High-Value Confirmation/i }));
    expect(onConfirm).not.toHaveBeenCalled();

    // Step 2 submit button disabled until explicit checkbox checked
    const finalBtn = screen.getByRole("button", { name: /Confirm High-Value Order/i });
    expect(finalBtn).toBeDisabled();

    await user.click(screen.getByRole("checkbox"));
    expect(finalBtn).toBeEnabled();
    await user.click(finalBtn);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith({
      confirmationId: "conf-token-123",
      confirmHighValue: true,
      deliveryAddress: "MG Road",
    });
  });
});
