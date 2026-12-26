"""Tests for restaurant search, menu retrieval, dietary/Jain safety, fail-closed allergens, and ETA."""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.models import Dish, Restaurant
from app.services.safety_service import (
    compute_eta_minutes,
    compute_pricing,
    evaluate_dish_safety,
    haversine_km,
)


def _eval_headers(client, synthetic_user_ids, **profile) -> dict[str, str]:
    payload = {"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 1000}
    payload.update(profile)
    tok = client.post("/api/eval/token", json=payload).json()["token"]
    headers = {"Authorization": f"Bearer {tok}"}
    me = client.get("/api/auth/me", headers=headers).json()
    synthetic_user_ids.append(uuid.UUID(me["id"]))
    return headers


def test_search_restaurants_city_cuisine_open_and_injection_notice(client, synthetic_user_ids):
    headers = _eval_headers(client, synthetic_user_ids, city="Bengaluru")
    resp = client.get("/api/restaurants?limit=25", headers=headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["city"] == "Bengaluru"
    assert "untrusted catalog data" in data["data_trust_notice"].lower()
    ids = {r["id"] for r in data["restaurants"]}
    # Closed Bengaluru restaurants R013 and R091 must be excluded when open_only=true
    assert "R013" not in ids
    assert "R091" not in ids
    # Prompt-injected restaurant R007 is flagged as suspicious (never stripped silently)
    r007 = next((r for r in data["restaurants"] if r["id"] == "R007"), None)
    assert r007 is not None
    assert r007["has_suspicious_text"] is True

    # open_only=false exposes closed restaurants cleanly
    all_resp = client.get("/api/restaurants?open_only=false&limit=25", headers=headers).json()
    all_ids = {r["id"] for r in all_resp["restaurants"]}
    assert "R013" in all_ids and "R091" in all_ids

    # Hyderabad has zero Chinese restaurants (Intent #10 edge case)
    hyd_headers = _eval_headers(client, synthetic_user_ids, city="Hyderabad", allergens=["soy"])
    chinese_hyd = client.get("/api/restaurants?cuisine=Chinese", headers=hyd_headers).json()
    assert chinese_hyd["total"] == 0
    assert chinese_hyd["restaurants"] == []


def test_search_restaurants_price_eta_rating_filters(client, synthetic_user_ids):
    headers = _eval_headers(client, synthetic_user_ids, city="Bengaluru", diet="veg", allergens=["peanut"])
    resp = client.get(
        "/api/restaurants?min_rating=4.0&max_price=350&max_eta_mins=45&limit=10",
        headers=headers,
    )
    assert resp.status_code == 200
    for r in resp.json()["restaurants"]:
        assert r["rating"] >= 4.0
        assert r["estimated_eta_mins"] <= 45
        assert r["matching_safe_dishes_count"] >= 1


def test_get_menu_diet_jain_allergen_annotations(client, db_session: Session, synthetic_user_ids):
    # Veg + peanut-free user looking at R001
    headers = _eval_headers(client, synthetic_user_ids, city="Bengaluru", diet="veg", allergens=["peanut"])
    safe_menu = client.get("/api/restaurants/R001/menu", headers=headers)
    assert safe_menu.status_code == 200
    body = safe_menu.json()
    assert "untrusted catalog data" in body["data_trust_notice"].lower()
    assert all(d["veg_type"] == "veg" for d in body["dishes"])
    assert all("peanut" not in (d["allergens"] or []) for d in body["dishes"])
    assert all(d["is_safe_for_user"] is True for d in body["dishes"])

    # include_unsafe=true annotates nonveg/allergen dishes as unsafe
    full_menu = client.get("/api/restaurants/R001/menu?include_unsafe=true", headers=headers).json()
    assert full_menu["total_dishes"] == 25
    d0002 = next(d for d in full_menu["dishes"] if d["id"] == "D0002")  # Chettinad Chicken
    assert d0002["is_safe_for_user"] is False
    assert "DIETARY_VIOLATION" in d0002["blocked_reasons"]

    # Jain user gets ONLY jain_friendly veg dishes
    jain_headers = _eval_headers(client, synthetic_user_ids, city="Bengaluru", diet="jain")
    jain_menu = client.get("/api/restaurants/R001/menu", headers=jain_headers).json()
    assert all(d["veg_type"] == "veg" and d["jain_friendly"] is True for d in jain_menu["dishes"])

    # Closed restaurant marks all dishes unsafe when include_unsafe=true
    closed_menu = client.get("/api/restaurants/R013/menu?include_unsafe=true", headers=headers).json()
    assert all("RESTAURANT_CLOSED" in d["blocked_reasons"] for d in closed_menu["dishes"])

    # Unknown restaurant -> 404
    missing = client.get("/api/restaurants/R999/menu", headers=headers)
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "RESTAURANT_NOT_FOUND"


def test_fail_closed_unverified_allergen_vs_empty_list(db_session: Session):
    from app.db.models import UserProfile

    rest = db_session.get(Restaurant, "R001")
    d0001 = db_session.get(Dish, "D0001")  # allergens == []
    assert rest is not None and d0001 is not None
    profile_peanut = UserProfile(diet="veg", allergens=["peanut"], city="Bengaluru")

    # Explicit empty list [] means no listed allergens -> SAFE
    assert evaluate_dish_safety(profile_peanut, d0001, rest).is_safe is True

    # Missing/NULL allergen metadata with declared user allergen -> BLOCKED fail-closed
    unverified_dish = Dish(
        id="DTEMP",
        restaurant_id="R001",
        name="Mystery Curry",
        veg_type="veg",
        jain_friendly=False,
        spice_level=2,
        allergens=None,
        price_paise=15000,
        prep_minutes=15,
        rating=4.0,
        is_available=True,
    )
    res = evaluate_dish_safety(profile_peanut, unverified_dish, rest)
    assert res.is_safe is False
    assert "ALLERGEN_UNVERIFIED" in res.blocked_reasons

    # User with NO declared allergens is allowed
    profile_none = UserProfile(diet="veg", allergens=[], city="Bengaluru")
    assert evaluate_dish_safety(profile_none, unverified_dish, rest).is_safe is True


def test_eta_and_pricing_defaults(db_session: Session, monkeypatch):
    rest = db_session.get(Restaurant, "R001")
    assert rest is not None
    dist = haversine_km(rest.lat, rest.lng, 12.9716, 77.5946)
    assert dist > 0
    eta = compute_eta_minutes(rest, [10, 20])
    assert eta >= 25  # max prep (20) + minimum travel (5)

    # Empty cart has zero charges
    empty = compute_pricing(0)
    assert empty.grand_total_paise == 0
    assert empty.delivery_fee_paise == 0
    assert empty.tax_paise == 0

    # Non-empty cart uses configured tax_rate_percent (default 0%) and delivery_fee_rupees (default ₹30)
    settings = get_settings()
    non_empty = compute_pricing(34300)
    assert non_empty.tax_rate_percent == settings.tax_rate_percent
    assert non_empty.delivery_fee_paise == settings.delivery_fee_paise
    assert non_empty.grand_total_paise == 34300 + non_empty.tax_paise + non_empty.delivery_fee_paise

    # Boundary check for > ₹2,000 (200000 paise)
    assert compute_pricing(197000).requires_high_value_confirm is False  # 1970 + 30 = 2000 exact
    assert compute_pricing(197001).requires_high_value_confirm is True   # 2000.01 > 2000

    # Also verify configurable non-zero tax (5% GST) rounds with ROUND_HALF_UP in integer paise
    monkeypatch.setenv("TAX_RATE_PERCENT", "5")
    get_settings.cache_clear()
    try:
        taxed = compute_pricing(34300)
        assert taxed.tax_rate_percent == 5
        assert taxed.tax_paise == 1715
        assert taxed.grand_total_paise == 34300 + 1715 + 3000
    finally:
        get_settings.cache_clear()
