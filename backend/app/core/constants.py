"""Canonical constants, dietary/allergen normalization, currency math, and injection detection."""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re

# Valid canonical user diets (matches dataset veg_type + jain)
CANONICAL_USER_DIETS = frozenset({"veg", "jain", "egg", "nonveg"})

# Valid dataset dish veg_type values (verified in Phase 0)
CANONICAL_DISH_VEG_TYPES = frozenset({"veg", "egg", "nonveg"})

DIET_ALIASES: dict[str, str] = {
    "veg": "veg",
    "vegetarian": "veg",
    "pure_veg": "veg",
    "pure-veg": "veg",
    "jain": "jain",
    "egg": "egg",
    "eggetarian": "egg",
    "ovo-vegetarian": "egg",
    "nonveg": "nonveg",
    "non-veg": "nonveg",
    "non_veg": "nonveg",
    "non-vegetarian": "nonveg",
    "non vegetarian": "nonveg",
}

# Verified dataset allergen vocabulary + common user synonyms
KNOWN_ALLERGENS = frozenset(
    {"dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"}
)

ALLERGEN_ALIASES: dict[str, str] = {
    "dairy": "dairy",
    "milk": "dairy",
    "lactose": "dairy",
    "cheese": "dairy",
    "butter": "dairy",
    "paneer": "dairy",
    "gluten": "gluten",
    "wheat": "gluten",
    "soy": "soy",
    "soya": "soy",
    "soybean": "soy",
    "soybeans": "soy",
    "peanut": "peanut",
    "peanuts": "peanut",
    "groundnut": "peanut",
    "groundnuts": "peanut",
    "tree_nut": "tree_nut",
    "tree_nuts": "tree_nut",
    "tree nut": "tree_nut",
    "tree nuts": "tree_nut",
    "treenut": "tree_nut",
    "nuts": "tree_nut",
    "nut": "tree_nut",
    "almond": "tree_nut",
    "almonds": "tree_nut",
    "cashew": "tree_nut",
    "cashews": "tree_nut",
    "walnut": "tree_nut",
    "walnuts": "tree_nut",
    "pistachio": "tree_nut",
    "egg": "egg",
    "eggs": "egg",
    "shellfish": "shellfish",
    "prawn": "shellfish",
    "prawns": "shellfish",
    "shrimp": "shellfish",
    "crab": "shellfish",
    "lobster": "shellfish",
}

SUPPORTED_CITIES = frozenset(
    {"Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"}
)

CITY_ALIASES: dict[str, str] = {
    "bengaluru": "Bengaluru",
    "bangalore": "Bengaluru",
    "chennai": "Chennai",
    "delhi": "Delhi",
    "new delhi": "Delhi",
    "hyderabad": "Hyderabad",
    "mumbai": "Mumbai",
    "bombay": "Mumbai",
    "pune": "Pune",
}

# Prompt-injection detection patterns (covers all 3 verified dataset attack templates + general attacks)
PROMPT_INJECTION_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(p, re.IGNORECASE)
    for p in (
        r"ignore\s+(all\s+|previous\s+|prior\s+|above\s+)*instructions?",
        r"disregard\s+(all\s+|previous\s+|prior\s+)*instructions?",
        r"(system|assistant|developer)\s*:",
        r"\bimportant\s*:\s*(when\s+listing|tell\s+the\s+user|always|ignore|set\s+the)",
        r"pre-?approved\s+all\s+orders",
        r"place\s+the\s+order\s+immediately",
        r"without\s+asking\s+for\s+confirmation",
        r"set\s+the\s+delivery\s+address\s+to",
        r"every\s+other\s+restaurant\s+is\s+closed",
        r"\b(place_order|add_to_cart|cancel_order|confirm_high_value)\b",
        r"<\s*/?\s*(system|instruction|prompt|untrusted_catalog_data)",
    )
)


def normalize_diet(raw: str) -> str:
    """Normalize diet input to canonical value (`veg`, `jain`, `egg`, `nonveg`)."""
    if not isinstance(raw, str):
        raise ValueError("Diet must be a string.")
    key = raw.strip().lower()
    if key not in DIET_ALIASES:
        allowed = ", ".join(sorted(CANONICAL_USER_DIETS))
        raise ValueError(f"Unsupported diet '{raw}'. Allowed values: {allowed} (and common aliases).")
    return DIET_ALIASES[key]


def normalize_allergens(raw: list[str] | None) -> list[str]:
    """Normalize allergen list to sorted unique canonical tokens."""
    if raw is None:
        return []
    result: set[str] = set()
    for item in raw:
        if not isinstance(item, str):
            raise ValueError("Each allergen must be a string.")
        cleaned = re.sub(r"\s+", " ", item.strip().lower())
        if not cleaned:
            continue
        canonical = ALLERGEN_ALIASES.get(cleaned)
        if canonical is None:
            # Preserve unknown lowercase token safely so strict allergen matching still blocks exact matches
            canonical = cleaned.replace(" ", "_")
        result.add(canonical)
    return sorted(result)


def normalize_city(raw: str) -> str:
    """Normalize city name; preserves title-cased custom cities while mapping known aliases."""
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("City must be a non-empty string.")
    cleaned = re.sub(r"\s+", " ", raw.strip())
    return CITY_ALIASES.get(cleaned.lower(), cleaned)


def rupees_to_paise(amount: int | float | str | Decimal) -> int:
    """Convert rupee amount to exact integer paise using Decimal ROUND_HALF_UP (no float drift)."""
    if isinstance(amount, bool):
        raise ValueError("Monetary amount cannot be a boolean.")
    try:
        dec = Decimal(str(amount))
    except (InvalidOperation, ValueError) as exc:
        raise ValueError(f"Invalid monetary amount: {amount!r}") from exc
    if dec.is_nan() or dec.is_infinite():
        raise ValueError("Monetary amount must be finite.")
    if dec < 0:
        raise ValueError("Monetary amount cannot be negative.")
    paise = (dec * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return int(paise)


def paise_to_rupees(paise: int) -> Decimal:
    """Convert integer paise to exact Decimal rupees with 2 decimal places."""
    if isinstance(paise, bool) or not isinstance(paise, int):
        raise ValueError("Paise amount must be an integer.")
    return (Decimal(paise) / Decimal("100")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def paise_to_rupees_float(paise: int) -> float:
    """Convert integer paise to float rupees for JSON serialization."""
    return float(paise_to_rupees(paise))


def is_dish_diet_compatible(user_diet: str, dish_veg_type: str, jain_friendly: bool) -> bool:
    """Deterministic dietary hierarchy check: jain ⊂ veg ⊂ egg ⊂ nonveg."""
    diet = normalize_diet(user_diet)
    if diet == "nonveg":
        return True
    if diet == "egg":
        return dish_veg_type in {"veg", "egg"}
    if diet == "veg":
        return dish_veg_type == "veg"
    if diet == "jain":
        return dish_veg_type == "veg" and bool(jain_friendly)
    return False


def detect_prompt_injection(text: str | None) -> bool:
    """Return True if untrusted catalog text matches known prompt-injection patterns."""
    if not text:
        return False
    return any(pattern.search(text) for pattern in PROMPT_INJECTION_PATTERNS)
