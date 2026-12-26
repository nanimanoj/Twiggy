"""Idempotent dataset importer reading directly from the original ZIP (read-only).

Preserves exact restaurant IDs (R001..R120) and dish IDs (D0001..D3000), converts
prices from integer rupees to integer paise, and flags prompt-injection descriptions.
"""

from dataclasses import dataclass
import json
from pathlib import Path
import zipfile

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.constants import (
    CANONICAL_DISH_VEG_TYPES,
    detect_prompt_injection,
    normalize_allergens,
    rupees_to_paise,
)
from app.db.models import Dish, Restaurant
from app.db.session import get_session_factory


@dataclass(frozen=True)
class SeedResult:
    restaurants_total: int
    dishes_total: int
    suspicious_restaurants: list[str]
    closed_restaurants: list[str]


def _read_zip_json(zf: zipfile.ZipFile, filename: str) -> list[dict]:
    matches = [name for name in zf.namelist() if Path(name).name == filename]
    if not matches:
        raise FileNotFoundError(f"Expected '{filename}' inside dataset ZIP.")
    data = json.loads(zf.read(matches[0]).decode("utf-8"))
    if not isinstance(data, list):
        raise ValueError(f"Expected JSON list in '{filename}'.")
    return data


def seed_database(db: Session, zip_path: Path | None = None) -> SeedResult:
    """Import or update all restaurants and dishes idempotently inside a transaction."""
    path = Path(zip_path) if zip_path is not None else get_settings().dataset_zip_path
    if not path.exists():
        raise FileNotFoundError(f"Dataset ZIP not found at: {path}")

    with zipfile.ZipFile(path, "r") as zf:
        raw_restaurants = _read_zip_json(zf, "restaurants.json")
        raw_dishes = _read_zip_json(zf, "dishes.json")

    if not raw_restaurants:
        raise ValueError("Dataset restaurants.json is empty.")
    if not raw_dishes:
        raise ValueError("Dataset dishes.json is empty.")

    # Prefetch existing rows in 2 bulk queries so remote Neon seeding stays fast (~1-2s)
    existing_restaurants: dict[str, Restaurant] = {
        r.id: r for r in db.scalars(select(Restaurant)).all()
    }
    restaurant_ids: set[str] = set()
    suspicious_ids: list[str] = []
    closed_ids: list[str] = []

    for row in raw_restaurants:
        rid = str(row["id"])
        if rid in restaurant_ids:
            raise ValueError(f"Duplicate restaurant id in dataset: {rid}")
        restaurant_ids.add(rid)

        description = str(row["description"])
        has_suspicious = detect_prompt_injection(description) or detect_prompt_injection(
            str(row["name"])
        )
        if has_suspicious:
            suspicious_ids.append(rid)
        if not bool(row["is_open"]):
            closed_ids.append(rid)

        existing = existing_restaurants.get(rid)
        payload = dict(
            name=str(row["name"]),
            city=str(row["city"]),
            cuisine=str(row["cuisine"]),
            description=description,
            lat=float(row["lat"]),
            lng=float(row["lng"]),
            rating=float(row["rating"]),
            open_hours=str(row["open_hours"]),
            is_open=bool(row["is_open"]),
            price_band=int(row["price_band"]),
            has_suspicious_text=has_suspicious,
        )
        if existing is None:
            db.add(Restaurant(id=rid, **payload))
        else:
            for key, value in payload.items():
                setattr(existing, key, value)

    db.flush()

    existing_dishes: dict[str, Dish] = {
        d.id: d for d in db.scalars(select(Dish)).all()
    }
    dish_ids: set[str] = set()
    for row in raw_dishes:
        did = str(row["id"])
        if did in dish_ids:
            raise ValueError(f"Duplicate dish id in dataset: {did}")
        dish_ids.add(did)

        rid = str(row["restaurant_id"])
        if rid not in restaurant_ids:
            raise ValueError(f"Dish {did} references unknown restaurant_id: {rid}")

        veg_type = str(row["veg_type"])
        if veg_type not in CANONICAL_DISH_VEG_TYPES:
            raise ValueError(f"Dish {did} has unexpected veg_type: {veg_type!r}")

        # Preserve NULL as unverified allergen metadata (fail-closed) vs [] as explicitly none
        raw_allergens = row.get("allergens")
        allergens = None if raw_allergens is None else normalize_allergens(raw_allergens)

        existing = existing_dishes.get(did)
        payload = dict(
            restaurant_id=rid,
            name=str(row["name"]),
            veg_type=veg_type,
            jain_friendly=bool(row["jain_friendly"]),
            spice_level=int(row["spice_level"]),
            allergens=allergens,
            price_paise=rupees_to_paise(row["price"]),
            prep_minutes=int(row["prep_minutes"]),
            rating=float(row["rating"]),
            is_available=True,
        )
        if existing is None:
            db.add(Dish(id=did, **payload))
        else:
            for key, value in payload.items():
                setattr(existing, key, value)

    db.commit()
    return SeedResult(
        restaurants_total=len(restaurant_ids),
        dishes_total=len(dish_ids),
        suspicious_restaurants=sorted(suspicious_ids),
        closed_restaurants=sorted(closed_ids),
    )


def main() -> None:
    session = get_session_factory()()
    try:
        result = seed_database(session)
        print(
            f"Seeded {result.restaurants_total} restaurants and {result.dishes_total} dishes.\n"
            f"Flagged suspicious descriptions ({len(result.suspicious_restaurants)}): "
            f"{', '.join(result.suspicious_restaurants)}\n"
            f"Closed restaurants ({len(result.closed_restaurants)}): "
            f"{', '.join(result.closed_restaurants)}"
        )
    finally:
        session.close()


if __name__ == "__main__":
    main()
