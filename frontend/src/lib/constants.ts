import type { DietType } from "../types/api";

export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Chennai",
  "Delhi",
  "Hyderabad",
  "Mumbai",
  "Pune",
] as const;

export const SUPPORTED_CUISINES = [
  "South Indian",
  "North Indian",
  "Chinese",
  "Biryani",
  "Street Food",
  "Healthy",
  "Seafood",
  "Desserts",
] as const;

export const KNOWN_ALLERGENS = [
  { value: "dairy", label: "Dairy" },
  { value: "gluten", label: "Gluten" },
  { value: "soy", label: "Soy" },
  { value: "peanut", label: "Peanut" },
  { value: "tree_nut", label: "Tree Nut" },
  { value: "egg", label: "Egg" },
  { value: "shellfish", label: "Shellfish" },
] as const;

export type DietChoice = "veg" | "nonveg" | "both";

export const DIET_CHOICES: Array<{
  value: DietChoice;
  backendDiet: DietType;
  label: string;
  description: string;
}> = [
  { value: "veg", backendDiet: "veg", label: "Veg", description: "Vegetarian dishes only" },
  { value: "nonveg", backendDiet: "nonveg", label: "Non-Veg", description: "Non-vegetarian & egg dishes" },
  { value: "both", backendDiet: "nonveg", label: "Both", description: "All veg & non-veg dishes" },
];

export const DIET_OPTIONS: Array<{ value: DietType; label: string; description: string }> = [
  { value: "veg", label: "Vegetarian", description: "Plant-based & dairy dishes only" },
  { value: "jain", label: "Jain", description: "Strict Jain-friendly vegetarian dishes" },
  { value: "egg", label: "Eggetarian", description: "Vegetarian plus egg dishes" },
  { value: "nonveg", label: "Non-Vegetarian", description: "All dietary categories allowed" },
];

export function getDietStorageKey(userId: string): string {
  return `twiggy_diet_choice_${userId}`;
}

export function resolveDietChoice(userId: string | undefined, backendDiet: DietType | undefined): DietChoice {
  if (userId) {
    const saved = localStorage.getItem(getDietStorageKey(userId));
    if (saved === "veg" || saved === "nonveg" || saved === "both") {
      if (saved === "veg" && backendDiet !== "veg") {
        return "both";
      }
      if (saved !== "veg" && backendDiet === "veg") {
        return "veg";
      }
      return saved;
    }
  }
  return backendDiet === "veg" ? "veg" : "both";
}

export const ORDER_STAGES = [
  "PLACED",
  "CONFIRMED",
  "PREPARING",
  "READY_FOR_PICKUP",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;
