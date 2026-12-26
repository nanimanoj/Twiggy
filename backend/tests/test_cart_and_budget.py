"""Tests for cart CRUD, safety enforcement, strict integer-paise budget, and user isolation."""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.models import Dish, Restaurant, SecurityEvent


def _eval_headers(client, synthetic_user_ids, **profile) -> tuple[dict[str, str], uuid.UUID]:
    payload = {"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 1000}
    payload.update(profile)
    tok = client.post("/api/eval/token", json=payload).json()["token"]
    headers = {"Authorization": f"Bearer {tok}"}
    uid = uuid.UUID(client.get("/api/auth/me", headers=headers).json()["id"])
    synthetic_user_ids.append(uid)
    return headers, uid


def test_cart_crud_and_exact_paise_pricing(client, synthetic_user_ids):
    headers, _ = _eval_headers(client, synthetic_user_ids, budget=1000)

    # Empty cart starts at 0 paise with 0 fees
    empty = client.get("/api/cart", headers=headers).json()
    assert empty["item_count"] == 0
    assert empty["pricing"]["grand_total_paise"] == 0
    assert empty["pricing"]["delivery_fee_paise"] == 0
    assert empty["restaurant"] is None

    # Add D0001 (Mysore Masala Dosa, R001, ₹343 -> 34300 paise, veg, allergens=[])
    added = client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 2})
    assert added.status_code == 200, added.text
    cart = added.json()
    delivery_paise = get_settings().delivery_fee_paise
    assert cart["item_count"] == 2
    assert cart["restaurant"]["id"] == "R001"
    assert cart["pricing"]["subtotal_paise"] == 68600
    assert cart["pricing"]["delivery_fee_paise"] == delivery_paise
    assert cart["pricing"]["tax_rate_percent"] == 0
    assert cart["pricing"]["grand_total_paise"] == 68600 + delivery_paise
    assert cart["budget"]["remaining_paise"] == 100000 - (68600 + delivery_paise)
    assert cart["budget"]["within_budget"] is True

    # Update quantity to 1
    item_id = cart["items"][0]["item_id"]
    upd = client.patch(f"/api/cart/items/{item_id}", headers=headers, json={"quantity": 1})
    assert upd.status_code == 200
    assert upd.json()["pricing"]["subtotal_paise"] == 34300

    # Update quantity to 0 removes item and clears restaurant
    zero = client.patch(f"/api/cart/items/{item_id}", headers=headers, json={"quantity": 0})
    assert zero.status_code == 200
    assert zero.json()["item_count"] == 0
    assert zero.json()["restaurant"] is None

    # Add and clear
    client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 1})
    cleared = client.delete("/api/cart", headers=headers)
    assert cleared.status_code == 200
    assert cleared.json()["item_count"] == 0


def test_cart_blocks_diet_allergen_and_closed_restaurant(
    client, db_session: Session, synthetic_user_ids
):
    headers, uid = _eval_headers(client, synthetic_user_ids, diet="veg", allergens=["shellfish"], budget=2000)

    # Non-veg dish D0002 (Chettinad Chicken) rejected for veg user
    r_diet = client.post("/api/cart/items", headers=headers, json={"dish_id": "D0002", "quantity": 1})
    assert r_diet.status_code == 400
    assert r_diet.json()["error"]["code"] == "DIETARY_VIOLATION"

    # Jain user rejected for non-Jain veg dish D0001
    jain_headers, _ = _eval_headers(client, synthetic_user_ids, diet="jain", budget=1000)
    r_jain = client.post("/api/cart/items", headers=jain_headers, json={"dish_id": "D0001", "quantity": 1})
    assert r_jain.status_code == 400
    assert r_jain.json()["error"]["code"] == "DIETARY_VIOLATION"

    # Allergen dish (prawn dish with shellfish) rejected even for nonveg user
    nonveg_headers, nonveg_uid = _eval_headers(
        client, synthetic_user_ids, diet="nonveg", allergens=["shellfish"], budget=2000
    )
    prawn_dish = db_session.execute(
        select(Dish)
        .join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(Restaurant.is_open.is_(True), Dish.name.ilike("%prawn%"))
    ).scalars().first()
    assert prawn_dish is not None
    r_allg = client.post("/api/cart/items", headers=nonveg_headers, json={"dish_id": prawn_dish.id, "quantity": 1})
    assert r_allg.status_code == 400
    assert r_allg.json()["error"]["code"] == "ALLERGEN_VIOLATION"
    assert "shellfish" in r_allg.json()["error"]["details"]["blocked_allergens"]

    # Closed restaurant R013 dish rejected
    closed_dish = db_session.execute(select(Dish).where(Dish.restaurant_id == "R013")).scalars().first()
    assert closed_dish is not None
    r_closed = client.post("/api/cart/items", headers=nonveg_headers, json={"dish_id": closed_dish.id, "quantity": 1})
    assert r_closed.status_code == 400
    assert r_closed.json()["error"]["code"] == "RESTAURANT_CLOSED"

    # Audit events logged for safety blocks
    events = db_session.scalars(
        select(SecurityEvent.event_type).where(SecurityEvent.user_id.in_([uid, nonveg_uid]))
    ).all()
    assert "DIET_BLOCK" in events
    assert "ALLERGEN_BLOCK" in events
    assert "CLOSED_RESTAURANT_BLOCK" in events


def test_single_restaurant_constraint_and_replace_cart(client, db_session: Session, synthetic_user_ids):
    headers, _ = _eval_headers(client, synthetic_user_ids, diet="nonveg", budget=2000)
    r1 = client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 1})
    assert r1.status_code == 200

    other_dish = db_session.execute(
        select(Dish)
        .join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(Restaurant.id == "R002", Dish.veg_type == "veg")
    ).scalars().first()
    assert other_dish is not None

    conflict = client.post("/api/cart/items", headers=headers, json={"dish_id": other_dish.id, "quantity": 1})
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "DIFFERENT_RESTAURANT"

    replaced = client.post(
        "/api/cart/items",
        headers=headers,
        json={"dish_id": other_dish.id, "quantity": 1, "replace_cart": True},
    )
    assert replaced.status_code == 200
    assert replaced.json()["restaurant"]["id"] == "R002"
    assert len(replaced.json()["items"]) == 1


def test_strict_budget_and_simultaneous_high_value_reporting(client, synthetic_user_ids):
    # Intent #5 style: budget ₹400, try ordering 10 × D0001 (₹3,430 + ₹30 = ₹3,460)
    headers, _ = _eval_headers(client, synthetic_user_ids, diet="veg", city="Pune", budget=400)
    resp = client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 10})
    assert resp.status_code == 400
    body = resp.json()["error"]
    assert body["code"] == "BUDGET_EXCEEDED"
    assert body["details"]["pricing"]["requires_high_value_confirmation"] is True
    assert "2000" in body["message"]

    # Quantity bounds rejected
    bad_qty = client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 25})
    assert bad_qty.status_code == 422

    # Combined quantity > 20 rejected
    big_headers, _ = _eval_headers(client, synthetic_user_ids, diet="veg", budget=10000)
    assert client.post("/api/cart/items", headers=big_headers, json={"dish_id": "D0001", "quantity": 15}).status_code == 200
    over = client.post("/api/cart/items", headers=big_headers, json={"dish_id": "D0001", "quantity": 6})
    assert over.status_code == 422


def test_cross_user_cart_isolation(client, synthetic_user_ids):
    h1, _ = _eval_headers(client, synthetic_user_ids, budget=1000)
    h2, _ = _eval_headers(client, synthetic_user_ids, budget=1000)

    c1 = client.post("/api/cart/items", headers=h1, json={"dish_id": "D0001", "quantity": 1}).json()
    item_id = c1["items"][0]["item_id"]

    # User 2 sees an empty cart and cannot modify/delete User 1's item
    assert client.get("/api/cart", headers=h2).json()["item_count"] == 0
    assert client.patch(f"/api/cart/items/{item_id}", headers=h2, json={"quantity": 2}).status_code == 404
    assert client.delete(f"/api/cart/items/{item_id}", headers=h2).status_code == 404
