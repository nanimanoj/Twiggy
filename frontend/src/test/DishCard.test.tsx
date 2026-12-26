import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DishCard } from "../components/restaurant/DishCard";
import type { Dish } from "../types/api";

const baseDish: Dish = {
  id: "D0001",
  restaurant_id: "R001",
  name: "Mysore Masala Dosa",
  veg_type: "veg",
  jain_friendly: true,
  spice_level: 3,
  allergens: [],
  price_paise: 34300,
  price_rupees: 343,
  prep_minutes: 10,
  rating: 4.5,
  is_available: true,
  is_safe_for_user: true,
  blocked_reasons: [],
};

describe("DishCard", () => {
  it("renders safe dish details and enables Add to Cart", () => {
    render(<DishCard dish={baseDish} isAdding={false} onAdd={vi.fn()} />);
    expect(screen.getByText("Mysore Masala Dosa")).toBeInTheDocument();
    expect(screen.getByText("₹343")).toBeInTheDocument();
    expect(screen.getByText("Jain Friendly")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add to Cart/i })).toBeEnabled();
  });

  it("disables unsafe allergen dishes and shows blocked reason", () => {
    const blocked: Dish = {
      ...baseDish,
      allergens: ["peanut"],
      is_safe_for_user: false,
      blocked_reasons: ["ALLERGEN_VIOLATION"],
    };
    render(<DishCard dish={blocked} isAdding={false} onAdd={vi.fn()} />);
    expect(screen.getByText("Contains Allergen")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Blocked/i })).toBeDisabled();
  });
});
