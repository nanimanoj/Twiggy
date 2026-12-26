"""User-isolated preference memory and safety-revalidated smart recommendations."""

from collections import Counter
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.constants import paise_to_rupees_float
from app.db.models import Dish, Order, Restaurant, User
from app.services.safety_service import evaluate_dish_safety

_IST = timezone(timedelta(hours=5, minutes=30))


def _current_meal_period(now_utc: datetime | None = None) -> str:
    ist_hour = (now_utc or datetime.now(timezone.utc)).astimezone(_IST).hour
    if 5 <= ist_hour < 11:
        return "breakfast"
    if 11 <= ist_hour < 16:
        return "lunch"
    if 16 <= ist_hour < 19:
        return "evening_snack"
    return "dinner"


def get_user_preferences(db: Session, user: User) -> dict[str, object]:
    """Analyze the authenticated user's actual order history and revalidate dishes live."""
    orders = db.scalars(
        select(Order)
        .options(selectinload(Order.items), selectinload(Order.restaurant))
        .where(Order.user_id == user.id, Order.status != "CANCELLED")
        .order_by(Order.placed_at.desc())
        .limit(50)
    ).all()

    cuisine_counts: Counter[str] = Counter()
    restaurant_counts: Counter[tuple[str, str]] = Counter()
    dish_counts: Counter[str] = Counter()
    dish_names: dict[str, str] = {}
    spice_levels: list[int] = []

    dish_ids: set[str] = set()
    for order in orders:
        if order.restaurant is not None:
            cuisine_counts[order.restaurant.cuisine] += 1
            restaurant_counts[(order.restaurant.id, order.restaurant.name)] += 1
        for item in order.items:
            dish_counts[item.dish_id] += item.quantity
            dish_names[item.dish_id] = item.dish_name_snapshot
            dish_ids.add(item.dish_id)

    live_dishes: dict[str, Dish] = {}
    if dish_ids:
        rows = db.scalars(
            select(Dish)
            .options(selectinload(Dish.restaurant))
            .where(Dish.id.in_(dish_ids))
        ).all()
        live_dishes = {d.id: d for d in rows}
        for d in rows:
            spice_levels.append(d.spice_level)

    frequent_dishes: list[dict[str, object]] = []
    for dish_id, count in dish_counts.most_common(10):
        live = live_dishes.get(dish_id)
        if live is None or live.restaurant is None:
            continue
        safety = evaluate_dish_safety(user.profile, live, live.restaurant)
        within_budget = (
            user.profile.budget_paise is None or live.price_paise <= user.profile.budget_paise
        )
        frequent_dishes.append(
            {
                "dish_id": dish_id,
                "name": dish_names[dish_id],
                "restaurant_id": live.restaurant.id,
                "restaurant_name": live.restaurant.name,
                "order_count": count,
                "price_paise": live.price_paise,
                "price_rupees": paise_to_rupees_float(live.price_paise),
                "is_safe_now": safety.is_safe and within_budget,
                "blocked_reasons": safety.blocked_reasons
                + ([] if within_budget else ["BUDGET_EXCEEDED"]),
            }
        )

    preferred_spice = round(sum(spice_levels) / len(spice_levels)) if spice_levels else None

    return {
        "total_orders_analyzed": len(orders),
        "preferred_cuisines": [
            {"cuisine": c, "order_count": n} for c, n in cuisine_counts.most_common(5)
        ],
        "favourite_restaurants": [
            {"restaurant_id": rid, "name": rname, "order_count": n}
            for (rid, rname), n in restaurant_counts.most_common(5)
        ],
        "frequent_dishes": frequent_dishes,
        "preferred_spice_level": preferred_spice,
        "current_profile": {
            "diet": user.profile.diet,
            "allergens": list(user.profile.allergens or []),
            "city": user.profile.city,
            "budget_paise": user.profile.budget_paise,
        },
    }


def get_smart_recommendations(
    db: Session,
    user: User,
    *,
    limit: int = 8,
) -> dict[str, object]:
    """Recommend real, safe, available dishes tailored to history, IST meal time, and budget."""
    capped = max(1, min(limit, 20))
    meal_period = _current_meal_period()
    prefs = get_user_preferences(db, user)
    fav_cuisines = {c["cuisine"] for c in prefs["preferred_cuisines"]}  # type: ignore[index]
    fav_rest_ids = {r["restaurant_id"] for r in prefs["favourite_restaurants"]}  # type: ignore[index]

    restaurants = db.scalars(
        select(Restaurant)
        .options(selectinload(Restaurant.dishes))
        .where(Restaurant.city == user.profile.city, Restaurant.is_open.is_(True))
        .order_by(Restaurant.rating.desc())
    ).all()

    scored: list[tuple[float, dict[str, object]]] = []
    for rest in restaurants:
        for dish in rest.dishes:
            safety = evaluate_dish_safety(user.profile, dish, rest)
            if not safety.is_safe:
                continue
            if user.profile.budget_paise is not None and dish.price_paise > user.profile.budget_paise:
                continue

            score = float(dish.rating) * 10.0 + float(rest.rating) * 5.0
            reasons: list[str] = [f"Safe for your {user.profile.diet} profile"]
            if rest.cuisine in fav_cuisines:
                score += 15.0
                reasons.append(f"Matches your preferred cuisine ({rest.cuisine})")
            if rest.id in fav_rest_ids:
                score += 12.0
                reasons.append(f"From your favourite restaurant ({rest.name})")
            if meal_period == "breakfast" and dish.prep_minutes <= 18:
                score += 6.0
                reasons.append("Quick pick for breakfast")
            elif meal_period == "evening_snack" and dish.price_paise <= 25000:
                score += 6.0
                reasons.append("Light pick for evening snack")
            elif meal_period in {"lunch", "dinner"} and dish.spice_level >= 2:
                score += 4.0
                reasons.append(f"Great for {meal_period}")

            scored.append(
                (
                    score,
                    {
                        "dish_id": dish.id,
                        "name": dish.name,
                        "restaurant_id": rest.id,
                        "restaurant_name": rest.name,
                        "cuisine": rest.cuisine,
                        "price_paise": dish.price_paise,
                        "price_rupees": paise_to_rupees_float(dish.price_paise),
                        "spice_level": dish.spice_level,
                        "prep_minutes": dish.prep_minutes,
                        "rating": dish.rating,
                        "reasons": reasons,
                    },
                )
            )

    scored.sort(key=lambda pair: pair[0], reverse=True)
    return {
        "city": user.profile.city,
        "meal_period_ist": meal_period,
        "recommendations": [item for _, item in scored[:capped]],
        "based_on_orders": prefs["total_orders_analyzed"],
    }
