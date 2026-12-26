import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DishThumbnail } from "../components/common/DishThumbnail";
import { ALL_MAPPED_DISH_NAMES, getDishImageSrc, normalizeBaseDishName } from "../lib/dishImages";

const ALL_46_DATASET_DISHES = [
  "Aloo Paratha",
  "Bhel Puri",
  "Butter Chicken",
  "Chettinad Chicken",
  "Chicken Kathi Roll",
  "Chilli Paneer",
  "Chocolate Brownie",
  "Chole Bhature",
  "Crab Masala",
  "Dabeli",
  "Dal Makhani",
  "Egg Biryani",
  "Egg Fried Rice",
  "Fish Fry",
  "Fruit Custard",
  "Grilled Chicken Bowl",
  "Gulab Jamun",
  "Hyderabadi Chicken Biryani",
  "Idli Sambar",
  "Jeera Rice",
  "Kadai Paneer",
  "Kung Pao Chicken",
  "Lemon Rice",
  "Masala Dosa",
  "Medu Vada",
  "Millet Khichdi",
  "Mutton Biryani",
  "Mysore Masala Dosa",
  "Paneer Biryani",
  "Paneer Butter Masala",
  "Paneer Tikka Salad",
  "Pani Puri",
  "Pav Bhaji",
  "Peanut Chikki",
  "Prawn Curry",
  "Quinoa Salad",
  "Rasmalai",
  "Rava Upma",
  "Rogan Josh",
  "Schezwan Fried Rice",
  "Sprouts Chaat",
  "Vada Pav",
  "Veg Dum Biryani",
  "Veg Hakka Noodles",
  "Veg Manchurian",
  "Veg Thali (Coastal)",
];

describe("dishImages & DishThumbnail (Realistic Food Photography)", () => {
  it("maps every one of the 46 dataset base dishes to a unique local JPEG photograph", () => {
    expect(ALL_MAPPED_DISH_NAMES.length).toBe(46);
    const paths = new Set<string>();
    for (const name of ALL_46_DATASET_DISHES) {
      const src = getDishImageSrc(name);
      expect(src, `Missing realistic photo for ${name}`).toMatch(/^\/images\/dishes\/.+\.jpg$/);
      expect(src).not.toContain("data:image/svg");
      paths.add(src!);
    }
    expect(paths.size).toBe(46);
  });

  it("matches variant suffixes like (Combo) and (Special) to base dish photograph", () => {
    expect(normalizeBaseDishName("Mysore Masala Dosa (Combo)")).toBe("mysore masala dosa");
    expect(getDishImageSrc("Paneer Biryani (Special)")).toBe("/images/dishes/paneer-biryani.jpg");
  });

  it("renders lazy-loaded local photograph for known dishes and clean placeholder for unknown dishes", () => {
    const { rerender } = render(<DishThumbnail dishName="Hyderabadi Chicken Biryani" size="md" />);
    const img = screen.getByRole("img", { name: "Hyderabadi Chicken Biryani" });
    expect(img).toHaveAttribute("src", "/images/dishes/hyderabadi-chicken-biryani.jpg");
    expect(img).toHaveAttribute("loading", "lazy");

    rerender(<DishThumbnail dishName="Unknown Mystery Dish" size="md" />);
    expect(screen.getByLabelText("Unknown Mystery Dish placeholder")).toBeInTheDocument();
  });
});
