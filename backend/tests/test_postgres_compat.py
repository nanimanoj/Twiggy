"""PostgreSQL-specific compatibility tests (Neon test branch ONLY).

These tests are automatically skipped unless `TEST_DATABASE_URL` points to a
separate PostgreSQL database/branch. Every mutating check runs inside a rolled-back
savepoint or cleans up only its own synthetic UUID user rows.
"""

from datetime import datetime, timedelta, timezone
import os
import uuid

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.security import hash_token
from app.db.models import AuthToken, Cart, CartItem, Dish, Order, OrderConfirmation, User, UserProfile

pytestmark = [
    pytest.mark.postgres,
    pytest.mark.skipif(
        not (os.getenv("TEST_DATABASE_URL", "").startswith(("postgres://", "postgresql"))),
        reason="Requires a separate PostgreSQL TEST_DATABASE_URL (never main Neon branch).",
    ),
]


def test_pg_jsonb_none_as_null(db_session: Session):
    """Ensure Python None on nullable JSONB stores SQL NULL (not JSON 'null')."""
    test_dish_id = f"DT{uuid.uuid4().hex[:10].upper()}"
    savepoint = db_session.begin_nested()
    try:
        dish = Dish(
            id=test_dish_id,
            restaurant_id="R001",
            name="Unverified Allergen Probe",
            veg_type="veg",
            jain_friendly=False,
            spice_level=1,
            allergens=None,
            price_paise=10000,
            prep_minutes=15,
            rating=4.0,
        )
        db_session.add(dish)
        db_session.flush()

        row = db_session.execute(
            text(
                "SELECT allergens IS NULL AS is_sql_null, "
                "jsonb_typeof(allergens) AS jb_type "
                "FROM dishes WHERE id = :id"
            ),
            {"id": test_dish_id},
        ).one()
        assert row.is_sql_null is True
        assert row.jb_type is None

        found = db_session.execute(
            select(Dish.id).where(Dish.id == test_dish_id, Dish.allergens.is_(None))
        ).scalar_one()
        assert found == test_dish_id
    finally:
        savepoint.rollback()


def test_pg_gin_index_exists(db_session: Session):
    """Verify PostgreSQL GIN index on dishes.allergens exists."""
    indexdef = db_session.execute(
        text(
            "SELECT indexdef FROM pg_indexes "
            "WHERE tablename = 'dishes' AND indexname = 'ix_dishes_allergens_gin'"
        )
    ).scalar_one_or_none()
    assert indexdef is not None, "Missing ix_dishes_allergens_gin index on dishes"
    assert "using gin" in indexdef.lower()


def test_pg_check_constraints_enforced(db_session: Session):
    """Verify CHECK constraints reject invalid rows in PostgreSQL."""
    # Invalid diet on user_profiles
    sp1 = db_session.begin_nested()
    try:
        u = User(
            email=f"ck-{uuid.uuid4().hex}@twiggy-test.local",
            password_hash=None,
            full_name="CK Probe",
            is_eval_user=True,
        )
        u.profile = UserProfile(diet="keto", allergens=[], city="Pune", budget_paise=50000)
        db_session.add(u)
        with pytest.raises(IntegrityError):
            db_session.flush()
    finally:
        sp1.rollback()

    # Non-positive budget on user_profiles
    sp2 = db_session.begin_nested()
    try:
        u = User(
            email=f"ck-{uuid.uuid4().hex}@twiggy-test.local",
            password_hash=None,
            full_name="CK Budget Probe",
            is_eval_user=True,
        )
        u.profile = UserProfile(diet="veg", allergens=[], city="Pune", budget_paise=0)
        db_session.add(u)
        with pytest.raises(IntegrityError):
            db_session.flush()
    finally:
        sp2.rollback()

    # Invalid spice_level & negative price on dishes
    sp3 = db_session.begin_nested()
    try:
        db_session.add(
            Dish(
                id=f"DC{uuid.uuid4().hex[:10].upper()}",
                restaurant_id="R001",
                name="Bad Spice",
                veg_type="veg",
                jain_friendly=False,
                spice_level=9,
                allergens=[],
                price_paise=10000,
                prep_minutes=15,
                rating=4.0,
            )
        )
        with pytest.raises(IntegrityError):
            db_session.flush()
    finally:
        sp3.rollback()

    sp4 = db_session.begin_nested()
    try:
        db_session.add(
            Dish(
                id=f"DP{uuid.uuid4().hex[:10].upper()}",
                restaurant_id="R001",
                name="Negative Price",
                veg_type="veg",
                jain_friendly=False,
                spice_level=2,
                allergens=[],
                price_paise=-1,
                prep_minutes=15,
                rating=4.0,
            )
        )
        with pytest.raises(IntegrityError):
            db_session.flush()
    finally:
        sp4.rollback()

    # Invalid cart_items quantity (> 20)
    sp5 = db_session.begin_nested()
    try:
        u = User(
            email=f"ck-{uuid.uuid4().hex}@twiggy-test.local",
            password_hash=None,
            full_name="CK Qty Probe",
            is_eval_user=True,
        )
        u.profile = UserProfile(diet="veg", allergens=[], city="Pune", budget_paise=50000)
        u.cart = Cart(version=1, restaurant_id="R001")
        db_session.add(u)
        db_session.flush()
        db_session.add(CartItem(cart_id=u.cart.id, dish_id="D0001", quantity=25))
        with pytest.raises(IntegrityError):
            db_session.flush()
    finally:
        sp5.rollback()

    # Invalid order status
    sp6 = db_session.begin_nested()
    try:
        u = User(
            email=f"ck-{uuid.uuid4().hex}@twiggy-test.local",
            password_hash=None,
            full_name="CK Status Probe",
            is_eval_user=True,
        )
        db_session.add(u)
        db_session.flush()
        db_session.add(
            Order(
                order_number=f"TG-TEST-{uuid.uuid4().hex[:12]}",
                user_id=u.id,
                restaurant_id="R001",
                status="UNKNOWN_STATUS",
                subtotal_paise=10000,
                tax_paise=500,
                delivery_fee_paise=0,
                grand_total_paise=10500,
                delivery_city="Bengaluru",
                estimated_delivery_mins=25,
            )
        )
        with pytest.raises(IntegrityError):
            db_session.flush()
    finally:
        sp6.rollback()


def test_pg_unique_constraints_and_no_duplicate_indexes(db_session: Session):
    """Verify single unique B-tree index per unique column and enforcement of UNIQUE errors."""
    for table, col in [
        ("users", "email"),
        ("auth_tokens", "jti"),
        ("order_confirmations", "token_hash"),
        ("orders", "order_number"),
    ]:
        rows = db_session.execute(
            text(
                "SELECT indexname FROM pg_indexes "
                "WHERE tablename = :t AND indexdef ILIKE '%UNIQUE%' "
                "AND indexdef ILIKE :col_pat"
            ),
            {"t": table, "col_pat": f"%({col})%"},
        ).all()
        assert len(rows) == 1, f"Expected exactly 1 unique index on {table}.{col}, found {rows}"

    dup_email = f"dup-{uuid.uuid4().hex}@twiggy-test.local"
    sp = db_session.begin_nested()
    try:
        db_session.add(User(email=dup_email, password_hash=None, full_name="One", is_eval_user=True))
        db_session.flush()
        db_session.add(User(email=dup_email, password_hash=None, full_name="Two", is_eval_user=True))
        with pytest.raises(IntegrityError):
            db_session.flush()
    finally:
        sp.rollback()


def test_pg_timestamptz_expiry_behavior(client, db_session: Session, synthetic_user_ids: list[uuid.UUID]):
    """Verify TIMESTAMPTZ columns persist timezone-aware UTC expiry accurately."""
    resp = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Hyderabad", "budget": 500},
    )
    assert resp.status_code == 200
    token = resp.json()["token"]
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    synthetic_user_ids.append(uuid.UUID(me.json()["id"]))

    token_row = db_session.execute(
        select(AuthToken).where(AuthToken.token_hash == hash_token(token))
    ).scalar_one()
    assert token_row.expires_at.tzinfo is not None

    # Force expiry in PostgreSQL using UTC NOW() - interval
    db_session.execute(
        text("UPDATE auth_tokens SET expires_at = NOW() - INTERVAL '10 seconds' WHERE id = :id"),
        {"id": token_row.id},
    )
    db_session.commit()

    expired = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert expired.status_code == 401
    assert expired.json()["error"]["code"] == "TOKEN_EXPIRED"


def test_pg_auth_eval_token_and_user_isolation(
    client, db_session: Session, synthetic_user_ids: list[uuid.UUID]
):
    """End-to-end PostgreSQL verification of auth, eval token isolation, and confirmation scoping."""
    r1 = client.post(
        "/api/eval/token",
        json={"diet": "jain", "allergens": ["peanut"], "city": "Pune", "budget": 600},
    )
    r2 = client.post(
        "/api/eval/token",
        json={"diet": "non_veg", "allergens": [], "city": "Delhi", "budget": 1200},
    )
    assert r1.status_code == 200 and r2.status_code == 200

    h1 = {"Authorization": f"Bearer {r1.json()['token']}"}
    h2 = {"Authorization": f"Bearer {r2.json()['token']}"}
    u1 = client.get("/api/auth/me", headers=h1).json()
    u2 = client.get("/api/auth/me", headers=h2).json()
    synthetic_user_ids.extend([uuid.UUID(u1["id"]), uuid.UUID(u2["id"])])

    assert u1["id"] != u2["id"]
    assert u1["profile"]["diet"] == "jain"
    assert u1["profile"]["allergens"] == ["peanut"]
    assert u2["profile"]["diet"] == "nonveg"

    c1 = db_session.execute(select(Cart).where(Cart.user_id == uuid.UUID(u1["id"]))).scalar_one()
    c2 = db_session.execute(select(Cart).where(Cart.user_id == uuid.UUID(u2["id"]))).scalar_one()
    assert c1.id != c2.id

    conf1 = OrderConfirmation(
        user_id=uuid.UUID(u1["id"]),
        cart_id=c1.id,
        token_hash=hash_token(f"pg-conf-{uuid.uuid4().hex}"),
        cart_snapshot_hash=f"pg-snap-{uuid.uuid4().hex}",
        subtotal_paise=15000,
        tax_paise=750,
        delivery_fee_paise=0,
        grand_total_paise=15750,
        requires_high_value_confirm=False,
        status="pending",
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
    )
    conf2 = OrderConfirmation(
        user_id=uuid.UUID(u2["id"]),
        cart_id=c2.id,
        token_hash=hash_token(f"pg-conf-{uuid.uuid4().hex}"),
        cart_snapshot_hash=f"pg-snap-{uuid.uuid4().hex}",
        subtotal_paise=15000,
        tax_paise=750,
        delivery_fee_paise=0,
        grand_total_paise=15750,
        requires_high_value_confirm=False,
        status="pending",
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
    )
    db_session.add_all([conf1, conf2])
    db_session.commit()

    # Updating user 1's diet invalidates only user 1's confirmation
    patch = client.patch("/api/auth/me", headers=h1, json={"diet": "veg"})
    assert patch.status_code == 200
    db_session.refresh(conf1)
    db_session.refresh(conf2)
    assert conf1.status == "invalidated"
    assert conf2.status == "pending"

    # Logout revokes only user 1's token
    assert client.post("/api/auth/logout", headers=h1).status_code == 200
    assert client.get("/api/auth/me", headers=h1).status_code == 401
    assert client.get("/api/auth/me", headers=h2).status_code == 200


def test_pg_order_confirmation_atomic_and_restrict(
    client, db_session: Session, synthetic_user_ids: list[uuid.UUID]
):
    """End-to-end PostgreSQL test for order placement, replay block, and RESTRICT FK."""
    tok = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 1000},
    ).json()["token"]
    headers = {"Authorization": f"Bearer {tok}"}
    uid = uuid.UUID(client.get("/api/auth/me", headers=headers).json()["id"])
    synthetic_user_ids.append(uid)

    assert client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 1}).status_code == 200
    preview = client.post("/api/orders/preview", headers=headers).json()
    placed = client.post("/api/orders", headers=headers, json={"confirmation_id": preview["confirmation_id"]})
    assert placed.status_code == 201

    # Replay must fail on PostgreSQL
    client.post("/api/cart/items", headers=headers, json={"dish_id": "D0001", "quantity": 1})
    replay = client.post("/api/orders", headers=headers, json={"confirmation_id": preview["confirmation_id"]})
    assert replay.status_code == 409
    assert replay.json()["error"]["code"] == "CONFIRMATION_ALREADY_USED"

    # ON DELETE RESTRICT must block deleting a dish referenced by order_items
    sp = db_session.begin_nested()
    try:
        with pytest.raises(IntegrityError):
            db_session.execute(text("DELETE FROM dishes WHERE id = 'D0001'"))
            db_session.flush()
    finally:
        sp.rollback()
