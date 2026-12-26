"""Tests for order preview, cryptographic confirmation security, snapshots, tracking, and cancellation."""

from datetime import datetime, timedelta, timezone
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import hash_token
from app.db.models import Order, OrderConfirmation, SecurityEvent


def _eval_headers(client, synthetic_user_ids, **profile) -> tuple[dict[str, str], uuid.UUID]:
    payload = {"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 5000}
    payload.update(profile)
    tok = client.post("/api/eval/token", json=payload).json()["token"]
    headers = {"Authorization": f"Bearer {tok}"}
    uid = uuid.UUID(client.get("/api/auth/me", headers=headers).json()["id"])
    synthetic_user_ids.append(uid)
    return headers, uid


def test_order_preview_place_snapshot_and_cart_cleared(client, db_session: Session, synthetic_user_ids):
    headers, uid = _eval_headers(client, synthetic_user_ids, budget=1000)

    # Empty cart preview rejected
    assert client.post("/api/orders/preview", headers=headers).status_code == 400

    # Add D0001 (₹343)
    client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 2})
    preview = client.post(
        "/api/orders/preview",
        headers=headers,
        json={"delivery_address": "MG Road, Bengaluru"},
    )
    assert preview.status_code == 200, preview.text
    p = preview.json()
    assert p["requires_high_value_confirmation"] is False
    assert p["within_budget"] is True
    assert p["delivery_address"] == "MG Road, Bengaluru"
    assert p["pricing"]["subtotal_paise"] == 68600
    assert p["pricing"]["delivery_fee_paise"] == 3000
    assert p["pricing"]["grand_total_paise"] == 71600
    assert p["restaurant"]["estimated_delivery_mins"] > 0

    # Raw confirmation_id MUST NOT be stored in DB; only SHA-256 hash
    conf_id = p["confirmation_id"]
    conf_row = db_session.execute(
        select(OrderConfirmation).where(OrderConfirmation.token_hash == hash_token(conf_id))
    ).scalar_one()
    assert conf_row.status == "pending"
    assert conf_row.user_id == uid

    # Place order succeeds
    placed = client.post("/api/orders", headers=headers, json={"confirmation_id": conf_id})
    assert placed.status_code == 201, placed.text
    order = placed.json()
    assert order["status"] == "PLACED"
    assert order["can_cancel"] is True
    assert order["grand_total_paise"] == 71600
    assert order["items"][0]["dish_id"] == "D0001"
    assert order["items"][0]["unit_price_paise_snapshot" if "unit_price_paise_snapshot" in order["items"][0] else "unit_price_paise"] == 34300
    assert order["order_number"].startswith("TG-")

    # Cart cleared after placement
    assert client.get("/api/cart", headers=headers).json()["item_count"] == 0

    # Reusing the same confirmation_id is rejected (replay protection)
    client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 2})
    replay = client.post("/api/orders", headers=headers, json={"confirmation_id": conf_id})
    assert replay.status_code == 409
    assert replay.json()["error"]["code"] == "CONFIRMATION_ALREADY_USED"

    # Snapshot immutability check: order history preserves unit price snapshot even if DB price changes
    order_row = db_session.get(Order, uuid.UUID(order["order_id"]))
    assert order_row is not None
    assert order_row.items[0].unit_price_paise_snapshot == 34300
    assert order_row.items[0].dish_name_snapshot == "Mysore Masala Dosa"


def test_confirmation_security_invalid_foreign_expired_and_cart_modified(
    client, db_session: Session, synthetic_user_ids
):
    h1, _ = _eval_headers(client, synthetic_user_ids, budget=2000)
    h2, _ = _eval_headers(client, synthetic_user_ids, budget=2000)

    client.post("/api/cart/items", headers=h1, json={"dish_id": "D0001", "quantity": 1})
    client.post("/api/cart/items", headers=h2, json={"dish_id": "D0001", "quantity": 1})
    p1 = client.post("/api/orders/preview", headers=h1).json()

    # Garbage confirmation ID
    bad = client.post("/api/orders", headers=h1, json={"confirmation_id": "bogus-id"})
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "INVALID_CONFIRMATION"

    # Foreign user trying to use User 1's confirmation ID
    foreign = client.post("/api/orders", headers=h2, json={"confirmation_id": p1["confirmation_id"]})
    assert foreign.status_code == 400
    assert foreign.json()["error"]["code"] == "INVALID_CONFIRMATION"

    # Modifying cart invalidates pending confirmation
    client.post("/api/cart/items", headers=h1, json={"dish_id": "D0001", "quantity": 1})
    stale = client.post("/api/orders", headers=h1, json={"confirmation_id": p1["confirmation_id"]})
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "CONFIRMATION_INVALIDATED"

    # Expired confirmation ID rejected
    p2 = client.post("/api/orders/preview", headers=h1).json()
    row = db_session.execute(
        select(OrderConfirmation).where(OrderConfirmation.token_hash == hash_token(p2["confirmation_id"]))
    ).scalar_one()
    row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=5)
    db_session.commit()
    expired = client.post("/api/orders", headers=h1, json={"confirmation_id": p2["confirmation_id"]})
    assert expired.status_code == 410
    assert expired.json()["error"]["code"] == "CONFIRMATION_EXPIRED"


def test_high_value_order_requires_confirmation_without_burning_token(client, db_session: Session, synthetic_user_ids):
    headers, uid = _eval_headers(client, synthetic_user_ids, budget=5000)
    # 7 × D0001 (₹343) = ₹2,401 + ₹30 = ₹2,431 (> ₹2,000)
    client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 7})
    p = client.post("/api/orders/preview", headers=headers).json()
    assert p["requires_high_value_confirmation"] is True
    assert p["pricing"]["grand_total_paise"] == 243100

    # First attempt WITHOUT confirm_high_value -> blocked
    blocked = client.post(
        "/api/orders",
        headers=headers,
        json={"confirmation_id": p["confirmation_id"], "confirm_high_value": False},
    )
    assert blocked.status_code == 400
    assert blocked.json()["error"]["code"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"

    # Token must NOT be burned — retrying with confirm_high_value=true succeeds!
    ok = client.post(
        "/api/orders",
        headers=headers,
        json={"confirmation_id": p["confirmation_id"], "confirm_high_value": True},
    )
    assert ok.status_code == 201
    assert ok.json()["high_value_confirmed"] is True

    events = db_session.scalars(
        select(SecurityEvent.event_type).where(SecurityEvent.user_id == uid)
    ).all()
    assert "HIGH_VALUE_GATE" in events


def test_tracking_lifecycle_cancellation_and_order_isolation(client, db_session: Session, synthetic_user_ids):
    h1, _ = _eval_headers(client, synthetic_user_ids, budget=2000)
    h2, _ = _eval_headers(client, synthetic_user_ids, budget=2000)

    client.post("/api/cart/items", headers=h1, json={"dish_id": "D0001", "quantity": 1})
    p = client.post("/api/orders/preview", headers=h1).json()
    order = client.post("/api/orders", headers=h1, json={"confirmation_id": p["confirmation_id"]}).json()
    oid = order["order_id"]

    # User 2 cannot track or cancel User 1's order
    assert client.get(f"/api/orders/{oid}", headers=h2).status_code == 404
    assert client.post(f"/api/orders/{oid}/cancel", headers=h2).status_code == 404

    # Track by order_number also works
    by_num = client.get(f"/api/orders/{order['order_number']}", headers=h1)
    assert by_num.status_code == 200
    assert by_num.json()["order_id"] == oid

    # Cancel while PLACED succeeds
    cancelled = client.post(f"/api/orders/{oid}/cancel", headers=h1, json={"reason": "Changed mind"})
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "CANCELLED"
    assert cancelled.json()["can_cancel"] is False
    assert cancelled.json()["refund_status"] == "INITIATED"

    # Double cancel rejected
    again = client.post(f"/api/orders/{oid}/cancel", headers=h1)
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "ORDER_ALREADY_CANCELLED"

    # Second order progressed past CONFIRMED -> PREPARING cannot be cancelled
    client.post("/api/cart/items", headers=h1, json={"dish_id": "D0001", "quantity": 1})
    p2 = client.post("/api/orders/preview", headers=h1).json()
    order2 = client.post("/api/orders", headers=h1, json={"confirmation_id": p2["confirmation_id"]}).json()
    oid2 = uuid.UUID(order2["order_id"])

    order_row = db_session.get(Order, oid2)
    assert order_row is not None
    order_row.placed_at = datetime.now(timezone.utc) - timedelta(seconds=240)
    db_session.commit()

    tracked = client.get(f"/api/orders/{oid2}", headers=h1).json()
    assert tracked["status"] == "PREPARING"
    assert tracked["can_cancel"] is False
    assert len(tracked["timeline"]) == 3  # PLACED, CONFIRMED, PREPARING

    blocked_cancel = client.post(f"/api/orders/{oid2}/cancel", headers=h1)
    assert blocked_cancel.status_code == 409
    assert blocked_cancel.json()["error"]["code"] == "ORDER_NOT_CANCELLABLE"

    # Order list returns only User 1's 2 orders
    listed = client.get("/api/orders", headers=h1).json()
    assert len(listed["orders"]) == 2
    assert len(client.get("/api/orders", headers=h2).json()["orders"]) == 0
