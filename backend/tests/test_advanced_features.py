"""Isolated SQLite tests for preference memory, smart recommendations, and group ordering."""

from datetime import datetime, timedelta, timezone
import uuid

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import Dish, GroupOrder, Restaurant


def _eval_headers(
    client: TestClient,
    *,
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
    budget: int = 1500,
) -> dict[str, str]:
    resp = client.post(
        "/api/eval/token",
        json={"diet": diet, "allergens": allergens or [], "city": city, "budget": budget},
    )
    assert resp.status_code == 200
    return {"Authorization": f"Bearer {resp.json()['token']}"}


def test_preferences_isolation_and_smart_recommendations(
    client: TestClient,
    db_session: Session,
) -> None:
    headers_a = _eval_headers(client, diet="nonveg", allergens=[], city="Bengaluru", budget=2000)
    headers_b = _eval_headers(client, diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)

    # User A places a real order
    rest = db_session.scalar(
        select(Restaurant).where(Restaurant.city == "Bengaluru", Restaurant.is_open.is_(True))
    )
    assert rest is not None
    dish = db_session.scalar(
        select(Dish).where(Dish.restaurant_id == rest.id, Dish.price_paise <= 50000)
    )
    assert dish is not None

    assert client.post("/api/cart/items", json={"dish_id": dish.id, "quantity": 1}, headers=headers_a).status_code in (200, 201)
    preview = client.post("/api/orders/preview", json={}, headers=headers_a)
    assert preview.status_code == 200
    placed = client.post("/api/orders", json={"confirmation_id": preview.json()["confirmation_id"]}, headers=headers_a)
    assert placed.status_code == 201

    # User A sees their order in preferences; User B is isolated with 0 orders
    prefs_a = client.get("/api/preferences", headers=headers_a).json()
    assert prefs_a["total_orders_analyzed"] == 1
    assert prefs_a["frequent_dishes"][0]["dish_id"] == dish.id

    prefs_b = client.get("/api/preferences", headers=headers_b).json()
    assert prefs_b["total_orders_analyzed"] == 0
    assert prefs_b["frequent_dishes"] == []

    # Smart recommendations respect User B's budget (₹500)
    recs_b = client.get("/api/recommendations?limit=5", headers=headers_b)
    assert recs_b.status_code == 200
    for rec in recs_b.json()["recommendations"]:
        assert rec["price_paise"] <= 50000


def test_group_order_lifecycle_isolation_and_permissions(
    client: TestClient,
    db_session: Session,
) -> None:
    owner = _eval_headers(client, diet="nonveg", allergens=[], city="Bengaluru", budget=5000)
    friend = _eval_headers(client, diet="veg", allergens=[], city="Bengaluru", budget=5000)
    outsider = _eval_headers(client, diet="veg", allergens=[], city="Bengaluru", budget=5000)

    # Owner creates group
    created = client.post("/api/groups", json={"title": "Team Lunch", "expires_in_minutes": 60}, headers=owner)
    assert created.status_code == 201
    group_id = created.json()["group_id"]
    invite_token = created.json()["invite_token"]

    # Outsider cannot read group
    assert client.get(f"/api/groups/{group_id}", headers=outsider).status_code == 403

    # Friend joins using invite token
    joined = client.post(f"/api/groups/join/{invite_token}", headers=friend)
    assert joined.status_code == 200
    assert len(joined.json()["participants"]) == 2

    # Find an open restaurant with a veg dish
    rest = db_session.scalar(
        select(Restaurant).where(Restaurant.city == "Bengaluru", Restaurant.is_open.is_(True))
    )
    assert rest is not None
    veg_dish = db_session.scalar(
        select(Dish).where(Dish.restaurant_id == rest.id, Dish.veg_type == "veg")
    )
    assert veg_dish is not None

    # Owner adds item
    add_owner = client.post(
        f"/api/groups/{group_id}/items",
        json={"dish_id": veg_dish.id, "quantity": 1},
        headers=owner,
    )
    assert add_owner.status_code == 201
    owner_item_id = add_owner.json()["participants"][0]["items"][0]["item_id"]

    # Friend cannot delete owner's item
    del_forbidden = client.delete(f"/api/groups/{group_id}/items/{owner_item_id}", headers=friend)
    assert del_forbidden.status_code == 403

    # Friend cannot confirm group order
    confirm_forbidden = client.post(f"/api/groups/{group_id}/confirm", headers=friend)
    assert confirm_forbidden.status_code == 403
    assert confirm_forbidden.json()["error"]["code"] == "ONLY_OWNER_CAN_CONFIRM"

    # Owner confirms group order
    confirmed = client.post(f"/api/groups/{group_id}/confirm", headers=owner)
    assert confirmed.status_code == 200
    assert confirmed.json()["status"] == "confirmed"

    # Expired invite rejected with 410
    exp_group = client.post("/api/groups", json={"title": "Expired", "expires_in_minutes": 10}, headers=owner).json()
    db_row = db_session.get(GroupOrder, uuid.UUID(exp_group["group_id"]))
    assert db_row is not None
    db_row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    db_session.commit()
    assert client.post(f"/api/groups/join/{exp_group['invite_token']}", headers=outsider).status_code == 410
