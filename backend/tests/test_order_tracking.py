"""Tests for simulated live order tracking endpoint and READY_FOR_PICKUP lifecycle."""

from datetime import datetime, timedelta, timezone
import uuid

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import Dish, Order, Restaurant, User
from app.services.order_service import get_order_tracking


def _create_user_token(client: TestClient, *, city: str = "Hyderabad", budget: int = 2000) -> tuple[str, dict[str, str]]:
    email = f"track-{uuid.uuid4().hex[:10]}@example.com"
    res = client.post(
        "/api/eval/token",
        json={"diet": "nonveg", "allergens": [], "city": city, "budget": budget},
    )
    assert res.status_code in (200, 201), res.text
    token = res.json()["token"]
    return email, {"Authorization": f"Bearer {token}"}


def _place_sample_order(client: TestClient, db_session: Session, headers: dict[str, str]) -> dict:
    restaurant = db_session.scalar(
        select(Restaurant).where(Restaurant.city == "Hyderabad", Restaurant.is_open.is_(True))
    )
    assert restaurant is not None
    dish = db_session.scalar(
        select(Dish).where(Dish.restaurant_id == restaurant.id, Dish.price_paise <= 50000)
    )
    assert dish is not None

    add_res = client.post(
        "/api/cart/items",
        json={"dish_id": dish.id, "quantity": 1},
        headers=headers,
    )
    assert add_res.status_code in (200, 201), add_res.text

    preview_res = client.post("/api/orders/preview", json={}, headers=headers)
    assert preview_res.status_code == 200, preview_res.text
    conf_id = preview_res.json()["confirmation_id"]

    place_res = client.post(
        "/api/orders",
        json={"confirmation_id": conf_id},
        headers=headers,
    )
    assert place_res.status_code == 201, place_res.text
    return place_res.json()


def test_tracking_requires_auth(client: TestClient) -> None:
    res = client.get(f"/api/orders/{uuid.uuid4()}/tracking")
    assert res.status_code == 401


def test_tracking_endpoint_returns_simulated_disclosure_and_coords(
    client: TestClient,
    db_session: Session,
) -> None:
    _, headers = _create_user_token(client)
    order = _place_sample_order(client, db_session, headers)

    res = client.get(f"/api/orders/{order['order_id']}/tracking", headers=headers)
    assert res.status_code == 200, res.text
    data = res.json()

    assert data["tracking_mode"] == "simulated"
    assert "simulated" in data["disclaimer"].lower()
    assert data["partner"]["is_simulated"] is True
    assert data["destination"]["is_city_center_approx"] is True
    assert isinstance(data["restaurant"]["lat"], float)
    assert isinstance(data["restaurant"]["lng"], float)
    assert data["route_distance_km"] >= 0
    assert data["remaining_distance_km"] == data["route_distance_km"]
    assert data["status"] == "PLACED"
    assert data["can_cancel"] is True


def test_tracking_isolates_orders_across_users(
    client: TestClient,
    db_session: Session,
) -> None:
    _, owner_headers = _create_user_token(client)
    _, other_headers = _create_user_token(client)
    order = _place_sample_order(client, db_session, owner_headers)

    res = client.get(f"/api/orders/{order['order_id']}/tracking", headers=other_headers)
    assert res.status_code == 404


def test_tracking_milestones_and_partner_interpolation(
    client: TestClient,
    db_session: Session,
) -> None:
    _, headers = _create_user_token(client)
    order_payload = _place_sample_order(client, db_session, headers)

    order = db_session.get(Order, uuid.UUID(order_payload["order_id"]))
    assert order is not None
    user = db_session.get(User, order.user_id)
    assert user is not None

    placed_at = order.placed_at
    if placed_at.tzinfo is None:
        placed_at = placed_at.replace(tzinfo=timezone.utc)

    # READY_FOR_PICKUP at 360s — not cancellable, rider still at restaurant
    ready = get_order_tracking(
        db_session, user, str(order.id), now=placed_at + timedelta(seconds=365)
    )
    assert ready["status"] == "READY_FOR_PICKUP"
    assert ready["can_cancel"] is False
    assert ready["partner"]["progress_ratio"] == 0.0
    assert ready["next_milestone"] == "OUT_FOR_DELIVERY"

    # Mid OUT_FOR_DELIVERY at 690s (midpoint between 480s and 900s)
    mid = get_order_tracking(
        db_session, user, str(order.id), now=placed_at + timedelta(seconds=690)
    )
    assert mid["status"] == "OUT_FOR_DELIVERY"
    assert mid["can_cancel"] is False
    assert 0.49 <= mid["partner"]["progress_ratio"] <= 0.51
    assert mid["remaining_distance_km"] < mid["route_distance_km"] or mid["route_distance_km"] == 0.0

    # DELIVERED at 950s
    delivered = get_order_tracking(
        db_session, user, str(order.id), now=placed_at + timedelta(seconds=950)
    )
    assert delivered["status"] == "DELIVERED"
    assert delivered["partner"]["progress_ratio"] == 1.0
    assert delivered["remaining_distance_km"] == 0.0
    assert delivered["estimated_delivery_mins"] == 0
    assert delivered["next_milestone"] is None
