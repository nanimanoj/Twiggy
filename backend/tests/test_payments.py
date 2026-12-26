"""Comprehensive tests for Razorpay Standard Checkout payment service and API endpoints."""

import uuid

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import hash_token
from app.db.models import Dish, Order, OrderConfirmation, Payment, Restaurant
from app.services.payment_service import compute_razorpay_signature

TEST_KEY_ID = "rzp_test_unit_key_1234"
TEST_KEY_SECRET = "unit_test_secret_never_exposed_5678"


class FakeRazorpayGateway:
    """Deterministic fake Razorpay adapter for isolated offline tests."""

    def __init__(self, *, payment_status: str = "captured", amount_override: int | None = None, currency_override: str | None = None) -> None:
        self.created_orders: list[dict] = []
        self.payment_status = payment_status
        self.amount_override = amount_override
        self.currency_override = currency_override
        self._last_order_id = ""
        self._last_amount = 0

    def create_order(self, *, amount_paise: int, currency: str, receipt: str, notes: dict[str, str]) -> dict:
        oid = f"order_test_{uuid.uuid4().hex[:14]}"
        self._last_order_id = oid
        self._last_amount = amount_paise
        self.created_orders.append({"id": oid, "amount": amount_paise, "currency": currency, "receipt": receipt})
        return {"id": oid, "amount": amount_paise, "currency": currency, "status": "created"}

    def fetch_payment(self, razorpay_payment_id: str) -> dict:
        return {
            "id": razorpay_payment_id,
            "order_id": self._last_order_id,
            "amount": self.amount_override if self.amount_override is not None else self._last_amount,
            "currency": self.currency_override or "INR",
            "status": self.payment_status,
            "method": "upi",
        }


def _configure_test_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PAYMENT_MODE", "razorpay")
    monkeypatch.setenv("RAZORPAY_KEY_ID", TEST_KEY_ID)
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", TEST_KEY_SECRET)
    get_settings.cache_clear()


def _clear_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PAYMENT_MODE", "razorpay")
    monkeypatch.delenv("RAZORPAY_KEY_ID", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_SECRET", raising=False)
    get_settings.cache_clear()


def _create_user_and_preview(
    client: TestClient,
    db_session: Session,
    *,
    budget: int = 5000,
    quantity: int = 1,
) -> tuple[dict[str, str], dict]:
    tok_res = client.post(
        "/api/eval/token",
        json={"diet": "nonveg", "allergens": [], "city": "Hyderabad", "budget": budget},
    )
    assert tok_res.status_code in (200, 201), tok_res.text
    headers = {"Authorization": f"Bearer {tok_res.json()['token']}"}

    rest = db_session.scalar(
        select(Restaurant).where(Restaurant.city == "Hyderabad", Restaurant.is_open.is_(True))
    )
    assert rest is not None
    dish = db_session.scalar(
        select(Dish).where(Dish.restaurant_id == rest.id, Dish.price_paise >= 25000)
    )
    assert dish is not None

    add_res = client.post("/api/cart/items", json={"dish_id": dish.id, "quantity": quantity}, headers=headers)
    assert add_res.status_code in (200, 201), add_res.text

    prev_res = client.post("/api/orders/preview", json={}, headers=headers)
    assert prev_res.status_code == 200, prev_res.text
    return headers, prev_res.json()


def test_payment_requires_auth(client: TestClient) -> None:
    res = client.post("/api/payments/create-order", json={"confirmation_id": "fake"})
    assert res.status_code == 401


def test_payment_returns_503_when_keys_missing(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _clear_keys(monkeypatch)
    headers, preview = _create_user_and_preview(client, db_session)
    res = client.post(
        "/api/payments/create-order",
        json={"confirmation_id": preview["confirmation_id"]},
        headers=headers,
    )
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "PAYMENT_NOT_CONFIGURED"
    get_settings.cache_clear()


def test_create_order_idempotency_and_confirmation_not_consumed(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_test_keys(monkeypatch)
    fake = FakeRazorpayGateway()
    monkeypatch.setattr("app.services.payment_service.get_razorpay_gateway", lambda: fake)

    headers, preview = _create_user_and_preview(client, db_session)

    # Extra forged amount field must be ignored — server always uses grand_total_paise
    res1 = client.post(
        "/api/payments/create-order",
        json={"confirmation_id": preview["confirmation_id"], "amount_paise": 100},
        headers=headers,
    )
    assert res1.status_code == 201, res1.text
    p1 = res1.json()
    assert p1["amount_paise"] == preview["pricing"]["grand_total_paise"]
    assert p1["razorpay_key_id"] == TEST_KEY_ID
    assert TEST_KEY_SECRET not in res1.text

    # Calling create-order again reuses the same Razorpay order (no duplicate gateway order)
    res2 = client.post(
        "/api/payments/create-order",
        json={"confirmation_id": preview["confirmation_id"]},
        headers=headers,
    )
    assert res2.status_code == 201, res2.text
    p2 = res2.json()
    assert p2["payment_id"] == p1["payment_id"]
    assert p2["razorpay_order_id"] == p1["razorpay_order_id"]
    assert len(fake.created_orders) == 1

    # OrderConfirmation MUST still be 'pending' (not consumed during payment-order creation)
    conf_row = db_session.scalar(
        select(OrderConfirmation).where(
            OrderConfirmation.token_hash == hash_token(preview["confirmation_id"])
        )
    )
    assert conf_row is not None
    assert conf_row.status == "pending"
    get_settings.cache_clear()


def test_invalid_signature_and_authorized_only_do_not_create_order(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_test_keys(monkeypatch)
    fake = FakeRazorpayGateway(payment_status="authorized")
    monkeypatch.setattr("app.services.payment_service.get_razorpay_gateway", lambda: fake)

    headers, preview = _create_user_and_preview(client, db_session)
    create_res = client.post(
        "/api/payments/create-order",
        json={"confirmation_id": preview["confirmation_id"]},
        headers=headers,
    )
    p = create_res.json()
    pay_id = f"pay_test_{uuid.uuid4().hex[:12]}"

    # 1. Invalid HMAC signature rejected
    bad_sig = client.post(
        "/api/payments/verify",
        json={
            "payment_id": p["payment_id"],
            "razorpay_order_id": p["razorpay_order_id"],
            "razorpay_payment_id": pay_id,
            "razorpay_signature": "deadbeef_invalid_signature",
        },
        headers=headers,
    )
    assert bad_sig.status_code == 400
    assert bad_sig.json()["error"]["code"] == "INVALID_PAYMENT_SIGNATURE"

    # 2. Valid signature, but status is only 'authorized' (NOT 'captured') -> REJECTED!
    valid_sig = compute_razorpay_signature(
        razorpay_order_id=p["razorpay_order_id"],
        razorpay_payment_id=pay_id,
        key_secret=TEST_KEY_SECRET,
    )
    auth_only = client.post(
        "/api/payments/verify",
        json={
            "payment_id": p["payment_id"],
            "razorpay_order_id": p["razorpay_order_id"],
            "razorpay_payment_id": pay_id,
            "razorpay_signature": valid_sig,
        },
        headers=headers,
    )
    assert auth_only.status_code == 400
    assert auth_only.json()["error"]["code"] == "PAYMENT_NOT_CAPTURED"

    # Cart is still intact and NO order was created
    cart_res = client.get("/api/cart", headers=headers)
    assert cart_res.json()["item_count"] == 1
    orders_res = client.get("/api/orders", headers=headers)
    assert len(orders_res.json()["orders"]) == 0
    get_settings.cache_clear()


def test_amount_mismatch_rejected_server_side(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_test_keys(monkeypatch)
    fake = FakeRazorpayGateway(payment_status="captured", amount_override=100)
    monkeypatch.setattr("app.services.payment_service.get_razorpay_gateway", lambda: fake)

    headers, preview = _create_user_and_preview(client, db_session)
    p = client.post(
        "/api/payments/create-order",
        json={"confirmation_id": preview["confirmation_id"]},
        headers=headers,
    ).json()
    pay_id = f"pay_test_{uuid.uuid4().hex[:12]}"
    sig = compute_razorpay_signature(
        razorpay_order_id=p["razorpay_order_id"],
        razorpay_payment_id=pay_id,
        key_secret=TEST_KEY_SECRET,
    )
    res = client.post(
        "/api/payments/verify",
        json={
            "payment_id": p["payment_id"],
            "razorpay_order_id": p["razorpay_order_id"],
            "razorpay_payment_id": pay_id,
            "razorpay_signature": sig,
        },
        headers=headers,
    )
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "PAYMENT_VERIFICATION_MISMATCH"
    get_settings.cache_clear()


def test_captured_payment_creates_single_order_and_verify_is_idempotent(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_test_keys(monkeypatch)
    fake = FakeRazorpayGateway(payment_status="captured")
    monkeypatch.setattr("app.services.payment_service.get_razorpay_gateway", lambda: fake)

    headers, preview = _create_user_and_preview(client, db_session)
    p = client.post(
        "/api/payments/create-order",
        json={"confirmation_id": preview["confirmation_id"]},
        headers=headers,
    ).json()
    pay_id = f"pay_test_{uuid.uuid4().hex[:12]}"
    sig = compute_razorpay_signature(
        razorpay_order_id=p["razorpay_order_id"],
        razorpay_payment_id=pay_id,
        key_secret=TEST_KEY_SECRET,
    )

    verify_payload = {
        "payment_id": p["payment_id"],
        "razorpay_order_id": p["razorpay_order_id"],
        "razorpay_payment_id": pay_id,
        "razorpay_signature": sig,
    }
    v1 = client.post("/api/payments/verify", json=verify_payload, headers=headers)
    assert v1.status_code == 200, v1.text
    d1 = v1.json()
    assert d1["status"] == "paid"
    assert d1["idempotent_replay"] is False
    assert d1["order"]["status"] == "PLACED"

    # Cart cleared after verified capture
    assert client.get("/api/cart", headers=headers).json()["item_count"] == 0

    # Duplicate callback MUST return the exact same order without creating a second one
    v2 = client.post("/api/payments/verify", json=verify_payload, headers=headers)
    assert v2.status_code == 200, v2.text
    d2 = v2.json()
    assert d2["idempotent_replay"] is True
    assert d2["order"]["order_id"] == d1["order"]["order_id"]

    # Cross-user cannot read or verify another user's payment
    other_tok = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Hyderabad", "budget": 1000},
    ).json()["token"]
    other_headers = {"Authorization": f"Bearer {other_tok}"}
    assert client.get(f"/api/payments/{p['payment_id']}", headers=other_headers).status_code == 404

    get_settings.cache_clear()


def test_failed_and_cancelled_outcomes_keep_cart_and_block_client_paid(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_test_keys(monkeypatch)
    fake = FakeRazorpayGateway(payment_status="captured")
    monkeypatch.setattr("app.services.payment_service.get_razorpay_gateway", lambda: fake)

    headers, preview = _create_user_and_preview(client, db_session)
    p = client.post(
        "/api/payments/create-order",
        json={"confirmation_id": preview["confirmation_id"]},
        headers=headers,
    ).json()

    # Client cannot directly set status="paid"
    forged = client.post(
        f"/api/payments/{p['payment_id']}/status",
        json={"status": "paid"},
        headers=headers,
    )
    assert forged.status_code == 422

    # Cancelled checkout keeps cart intact and creates no order
    cancelled = client.post(
        f"/api/payments/{p['payment_id']}/status",
        json={"status": "cancelled", "reason": "User dismissed modal"},
        headers=headers,
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    assert client.get("/api/cart", headers=headers).json()["item_count"] == 1
    assert len(client.get("/api/orders", headers=headers).json()["orders"]) == 0
    get_settings.cache_clear()


def test_high_value_payment_requires_dual_confirmation(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_test_keys(monkeypatch)
    fake = FakeRazorpayGateway(payment_status="captured")
    monkeypatch.setattr("app.services.payment_service.get_razorpay_gateway", lambda: fake)

    headers, preview = _create_user_and_preview(client, db_session, budget=10000, quantity=8)
    assert preview["requires_high_value_confirmation"] is True

    blocked = client.post(
        "/api/payments/create-order",
        json={"confirmation_id": preview["confirmation_id"], "confirm_high_value": False},
        headers=headers,
    )
    assert blocked.status_code == 400
    assert blocked.json()["error"]["code"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"

    allowed = client.post(
        "/api/payments/create-order",
        json={"confirmation_id": preview["confirmation_id"], "confirm_high_value": True},
        headers=headers,
    )
    assert allowed.status_code == 201
    assert allowed.json()["high_value_confirmed"] is True
    get_settings.cache_clear()


def test_payment_history_is_user_isolated(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_test_keys(monkeypatch)
    fake = FakeRazorpayGateway(payment_status="captured")
    monkeypatch.setattr("app.services.payment_service.get_razorpay_gateway", lambda: fake)

    headers_a, preview_a = _create_user_and_preview(client, db_session, budget=2000, quantity=1)
    headers_b, _ = _create_user_and_preview(client, db_session, budget=2000, quantity=1)

    created = client.post(
        "/api/payments/create-order",
        json={"confirmation_id": preview_a["confirmation_id"]},
        headers=headers_a,
    )
    assert created.status_code == 201
    pid = created.json()["payment_id"]

    hist_a = client.get("/api/payments", headers=headers_a)
    assert hist_a.status_code == 200
    assert [p["payment_id"] for p in hist_a.json()["payments"]] == [pid]

    hist_b = client.get("/api/payments", headers=headers_b)
    assert hist_b.status_code == 200
    assert hist_b.json()["payments"] == []
    get_settings.cache_clear()


def test_razorpay_webhook_signature_and_events(
    client: TestClient,
    db_session: Session,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import hashlib
    import hmac
    import json

    _configure_test_keys(monkeypatch)
    monkeypatch.delenv("RAZORPAY_WEBHOOK_SECRET", raising=False)
    get_settings.cache_clear()

    # Unconfigured webhook fails closed with 503
    unconf = client.post("/api/payments/webhook", content=b"{}", headers={"X-Razorpay-Signature": "abc"})
    assert unconf.status_code == 503
    assert unconf.json()["error"]["code"] == "WEBHOOK_NOT_CONFIGURED"

    webhook_secret = "whsec_test_secret_12345"
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", webhook_secret)
    get_settings.cache_clear()

    fake = FakeRazorpayGateway(payment_status="captured")
    monkeypatch.setattr("app.services.payment_service.get_razorpay_gateway", lambda: fake)
    headers_a, preview_a = _create_user_and_preview(client, db_session, budget=2000, quantity=1)
    created = client.post(
        "/api/payments/create-order",
        json={"confirmation_id": preview_a["confirmation_id"]},
        headers=headers_a,
    )
    assert created.status_code == 201
    rzp_order_id = created.json()["razorpay_order_id"]
    payment_id = created.json()["payment_id"]

    # Bad signature rejected
    bad_body = json.dumps({"event": "payment.failed"}).encode("utf-8")
    bad = client.post(
        "/api/payments/webhook",
        content=bad_body,
        headers={"X-Razorpay-Signature": "bad-sig", "Content-Type": "application/json"},
    )
    assert bad.status_code == 401
    assert bad.json()["error"]["code"] == "INVALID_WEBHOOK_SIGNATURE"

    # Valid payment.failed webhook updates status
    fail_payload = {
        "event": "payment.failed",
        "payload": {
            "payment": {
                "entity": {
                    "id": "pay_fail_001",
                    "order_id": rzp_order_id,
                    "error_description": "Bank declined",
                }
            }
        },
    }
    fail_body = json.dumps(fail_payload).encode("utf-8")
    fail_sig = hmac.new(webhook_secret.encode("utf-8"), fail_body, hashlib.sha256).hexdigest()
    ok_fail = client.post(
        "/api/payments/webhook",
        content=fail_body,
        headers={"X-Razorpay-Signature": fail_sig, "Content-Type": "application/json"},
    )
    assert ok_fail.status_code == 200
    assert ok_fail.json()["status"] == "failed"

    status_resp = client.get(f"/api/payments/{payment_id}", headers=headers_a)
    assert status_resp.status_code == 200
    assert status_resp.json()["status"] == "failed"
    assert status_resp.json()["failure_reason"] == "Bank declined"
    get_settings.cache_clear()
