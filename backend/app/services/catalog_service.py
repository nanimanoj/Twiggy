"""Restaurant discovery and safety-annotated menu retrieval services."""

from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.constants import normalize_city, paise_to_rupees_float, rupees_to_paise
from app.core.exceptions import AppError
from app.db.models import Dish, Restaurant, UserProfile
from app.services.safety_service import (
    DATA_TRUST_NOTICE,
    compute_eta_minutes,
    evaluate_dish_safety,
)


def _serialize_restaurant(
    restaurant: Restaurant,
    *,
    matching_safe_dishes_count: int | None = None,
    estimated_eta_mins: int | None = None,
) -> dict[str, object]:
    payload: dict[str, object] = {
        "id": restaurant.id,
        "name": restaurant.name,
        "city": restaurant.city,
        "cuisine": restaurant.cuisine,
        "description": restaurant.description,
        "lat": restaurant.lat,
        "lng": restaurant.lng,
        "rating": restaurant.rating,
        "open_hours": restaurant.open_hours,
        "is_open": restaurant.is_open,
        "price_band": restaurant.price_band,
        "has_suspicious_text": restaurant.has_suspicious_text,
    }
    if matching_safe_dishes_count is not None:
        payload["matching_safe_dishes_count"] = matching_safe_dishes_count
    if estimated_eta_mins is not None:
        payload["estimated_eta_mins"] = estimated_eta_mins
    return payload


def _serialize_dish(dish: Dish, safety_is_safe: bool, blocked_reasons: list[str]) -> dict[str, object]:
    return {
        "id": dish.id,
        "restaurant_id": dish.restaurant_id,
        "name": dish.name,
        "veg_type": dish.veg_type,
        "jain_friendly": dish.jain_friendly,
        "spice_level": dish.spice_level,
        "allergens": None if dish.allergens is None else list(dish.allergens),
        "price_paise": dish.price_paise,
        "price_rupees": paise_to_rupees_float(dish.price_paise),
        "prep_minutes": dish.prep_minutes,
        "rating": dish.rating,
        "is_available": dish.is_available,
        "is_safe_for_user": safety_is_safe,
        "blocked_reasons": blocked_reasons,
    }


def search_restaurants(
    db: Session,
    profile: UserProfile,
    *,
    query: str | None = None,
    city: str | None = None,
    cuisine: str | None = None,
    open_only: bool = True,
    min_rating: float | None = None,
    max_price_rupees: float | None = None,
    max_eta_mins: int | None = None,
    user_lat: float | None = None,
    user_lng: float | None = None,
    limit: int = 10,
    offset: int = 0,
) -> dict[str, object]:
    """Search restaurants with dietary/allergen safety awareness, price & ETA filtering."""
    effective_city = normalize_city(city) if city else profile.city
    capped_limit = max(1, min(limit, 25))
    safe_offset = max(0, offset)
    max_price_paise = rupees_to_paise(max_price_rupees) if max_price_rupees is not None else None
    q_lower = query.strip().lower() if query and query.strip() else None
    cuisine_lower = cuisine.strip().lower() if cuisine and cuisine.strip() else None

    stmt = (
        select(Restaurant)
        .options(selectinload(Restaurant.dishes))
        .where(Restaurant.city == effective_city)
    )
    if open_only:
        stmt = stmt.where(Restaurant.is_open.is_(True))
    if min_rating is not None:
        stmt = stmt.where(Restaurant.rating >= min_rating)

    restaurants = db.scalars(stmt.order_by(Restaurant.rating.desc(), Restaurant.id.asc())).all()

    matched: list[dict[str, object]] = []
    for rest in restaurants:
        if cuisine_lower and rest.cuisine.lower() != cuisine_lower:
            continue

        # Check query match against restaurant name, cuisine, or any dish name (never trust description!)
        rest_text_match = (
            q_lower is None
            or q_lower in rest.name.lower()
            or q_lower in rest.cuisine.lower()
        )

        # Evaluate safety for each dish (evaluate diet/allergens/availability ignoring open status for display when open_only=False)
        safe_dishes: list[Dish] = []
        for dish in rest.dishes:
            safety = evaluate_dish_safety(profile, dish, rest)
            # If open_only=False, keep closed restaurants inspectable while counting diet/allergen-safe dishes
            blocking_non_open = [r for r in safety.blocked_reasons if r != "RESTAURANT_CLOSED"]
            is_dish_ok = safety.is_safe if open_only else (len(blocking_non_open) == 0)
            if not is_dish_ok:
                continue
            if max_price_paise is not None and dish.price_paise > max_price_paise:
                continue
            if q_lower is not None and not rest_text_match and q_lower not in dish.name.lower():
                continue
            safe_dishes.append(dish)

        if not rest_text_match and not safe_dishes:
            continue
        if max_price_paise is not None and not safe_dishes:
            continue

        # Estimate restaurant ETA using the fastest safe dish prep time (or overall minimum)
        prep_candidates = [d.prep_minutes for d in safe_dishes] or [d.prep_minutes for d in rest.dishes]
        eta_mins = compute_eta_minutes(
            rest,
            [min(prep_candidates)] if prep_candidates else [15],
            user_lat=user_lat,
            user_lng=user_lng,
        )
        if max_eta_mins is not None and eta_mins > max_eta_mins:
            continue

        # When filtering by diet/allergens on open restaurants, skip restaurants with zero safe dishes
        if open_only and not safe_dishes and (q_lower is not None or max_price_paise is not None):
            continue

        matched.append(
            _serialize_restaurant(
                rest,
                matching_safe_dishes_count=len(safe_dishes),
                estimated_eta_mins=eta_mins,
            )
        )

    total = len(matched)
    page = matched[safe_offset : safe_offset + capped_limit]
    return {
        "city": effective_city,
        "total": total,
        "limit": capped_limit,
        "offset": safe_offset,
        "applied_filters": {
            "diet": profile.diet,
            "allergens": list(profile.allergens or []),
            "budget_paise": profile.budget_paise,
            "budget_rupees": None
            if profile.budget_paise is None
            else paise_to_rupees_float(profile.budget_paise),
            "open_only": open_only,
            "cuisine": cuisine,
            "query": query,
            "max_price_rupees": max_price_rupees,
            "max_eta_mins": max_eta_mins,
            "min_rating": min_rating,
        },
        "restaurants": page,
        "data_trust_notice": DATA_TRUST_NOTICE,
    }


def get_restaurant_detail(
    db: Session,
    restaurant_id: str,
    user_lat: float | None = None,
    user_lng: float | None = None,
) -> dict[str, object]:
    rest = db.execute(
        select(Restaurant).options(selectinload(Restaurant.dishes)).where(Restaurant.id == restaurant_id)
    ).scalar_one_or_none()
    if rest is None:
        raise AppError(
            code="RESTAURANT_NOT_FOUND",
            message=f"Restaurant '{restaurant_id}' was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    min_prep = [min(d.prep_minutes for d in rest.dishes)] if rest.dishes else [15]
    eta = compute_eta_minutes(rest, min_prep, user_lat=user_lat, user_lng=user_lng)
    return {
        "restaurant": _serialize_restaurant(rest, estimated_eta_mins=eta),
        "data_trust_notice": DATA_TRUST_NOTICE,
    }


def get_menu(
    db: Session,
    profile: UserProfile,
    restaurant_id: str,
    *,
    query: str | None = None,
    min_spice: int | None = None,
    max_spice: int | None = None,
    max_price_rupees: float | None = None,
    jain_only: bool = False,
    include_unsafe: bool = False,
    user_lat: float | None = None,
    user_lng: float | None = None,
) -> dict[str, object]:
    """Return a restaurant's menu annotated with per-dish user safety evaluation."""
    rest = db.execute(
        select(Restaurant).options(selectinload(Restaurant.dishes)).where(Restaurant.id == restaurant_id)
    ).scalar_one_or_none()
    if rest is None:
        raise AppError(
            code="RESTAURANT_NOT_FOUND",
            message=f"Restaurant '{restaurant_id}' was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    q_lower = query.strip().lower() if query and query.strip() else None
    max_price_paise = rupees_to_paise(max_price_rupees) if max_price_rupees is not None else None

    dishes_out: list[dict[str, object]] = []
    for dish in sorted(rest.dishes, key=lambda d: d.id):
        if q_lower and q_lower not in dish.name.lower():
            continue
        if min_spice is not None and dish.spice_level < min_spice:
            continue
        if max_spice is not None and dish.spice_level > max_spice:
            continue
        if max_price_paise is not None and dish.price_paise > max_price_paise:
            continue
        if jain_only and not (dish.veg_type == "veg" and dish.jain_friendly):
            continue

        safety = evaluate_dish_safety(profile, dish, rest)
        if not include_unsafe and not safety.is_safe:
            continue
        dishes_out.append(_serialize_dish(dish, safety.is_safe, safety.blocked_reasons))

    min_prep = [min(d.prep_minutes for d in rest.dishes)] if rest.dishes else [15]
    eta = compute_eta_minutes(rest, min_prep, user_lat=user_lat, user_lng=user_lng)

    return {
        "restaurant": _serialize_restaurant(rest, estimated_eta_mins=eta),
        "user_constraints": {
            "diet": profile.diet,
            "allergens": list(profile.allergens or []),
            "budget_paise": profile.budget_paise,
            "budget_rupees": None
            if profile.budget_paise is None
            else paise_to_rupees_float(profile.budget_paise),
        },
        "total_dishes": len(dishes_out),
        "dishes": dishes_out,
        "data_trust_notice": DATA_TRUST_NOTICE,
    }
