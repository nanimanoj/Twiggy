"""Tests for JWT authentication, eval token provisioning, user isolation, and profile validation."""

from datetime import datetime, timedelta, timezone
import uuid

import jwt
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.security import create_access_token, hash_token
from app.db.models import AuthToken, Cart, OrderConfirmation


def _register(client, email: str, **overrides) -> dict:
    payload = {
        "email": email,
        "password": "123456",
        "full_name": "Test User",
        "diet": "veg",
        "allergens": ["peanut"],
        "city": "Bengaluru",
        "budget": 500,
    }
    payload.update(overrides)
    resp = client.post("/api/auth/register", json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_register_login_me_logout_flow(client, synthetic_user_ids: list[uuid.UUID]):
    email = f"alice-{uuid.uuid4().hex}@example.com"
    reg = _register(client, email, allergens=["Peanuts", "Milk"], city="bangalore", budget=750.5)
    synthetic_user_ids.append(uuid.UUID(reg["user"]["id"]))

    assert reg["token_type"] == "bearer"
    assert reg["user"]["profile"]["diet"] == "veg"
    assert reg["user"]["profile"]["allergens"] == ["dairy", "peanut"]
    assert reg["user"]["profile"]["city"] == "Bengaluru"
    assert reg["user"]["profile"]["budget_paise"] == 75050
    assert reg["user"]["profile"]["budget_rupees"] == 750.5

    # Duplicate email rejected
    dup = client.post(
        "/api/auth/register",
        json={"email": email.upper(), "password": "123456", "full_name": "Dup"},
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "EMAIL_ALREADY_EXISTS"

    # Wrong password rejected
    bad_login = client.post("/api/auth/login", json={"email": email, "password": "WrongPassword"})
    assert bad_login.status_code == 401
    assert bad_login.json()["error"]["code"] == "INVALID_CREDENTIALS"

    # Valid login works
    login = client.post("/api/auth/login", json={"email": email, "password": "123456"})
    assert login.status_code == 200
    token = login.json()["token"]

    headers = {"Authorization": f"Bearer {token}"}
    me = client.get("/api/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["email"] == email

    # Logout revokes token immediately
    lo = client.post("/api/auth/logout", headers=headers)
    assert lo.status_code == 200
    after = client.get("/api/auth/me", headers=headers)
    assert after.status_code == 401
    assert after.json()["error"]["code"] == "TOKEN_REVOKED"


def test_invalid_tokens_rejected(
    client, db_session: Session, synthetic_user_ids: list[uuid.UUID]
):
    # Missing header
    assert client.get("/api/auth/me").status_code == 401

    # Garbage token
    r1 = client.get("/api/auth/me", headers={"Authorization": "Bearer not-a-jwt"})
    assert r1.status_code == 401
    assert r1.json()["error"]["code"] == "INVALID_TOKEN"

    # Signed with wrong secret
    forged = jwt.encode(
        {
            "sub": str(uuid.uuid4()),
            "jti": uuid.uuid4().hex,
            "iat": int(datetime.now(timezone.utc).timestamp()),
            "exp": int((datetime.now(timezone.utc) + timedelta(minutes=10)).timestamp()),
            "typ": "access",
        },
        "wrong-secret-key-0000000000000000000000",
        algorithm="HS256",
    )
    r2 = client.get("/api/auth/me", headers={"Authorization": f"Bearer {forged}"})
    assert r2.status_code == 401

    # Unregistered token signed with real secret (missing from DB registry)
    raw_unregistered, _, _ = create_access_token(uuid.uuid4())
    r3 = client.get("/api/auth/me", headers={"Authorization": f"Bearer {raw_unregistered}"})
    assert r3.status_code == 401
    assert r3.json()["error"]["code"] == "INVALID_TOKEN"

    # Expired DB token rejected
    eval_resp = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Hyderabad", "budget": 500},
    )
    assert eval_resp.status_code == 200
    tok = eval_resp.json()["token"]
    me_id = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}"}).json()["id"]
    synthetic_user_ids.append(uuid.UUID(me_id))

    row = db_session.execute(
        select(AuthToken).where(AuthToken.token_hash == hash_token(tok))
    ).scalar_one()
    row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    db_session.commit()

    r4 = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}"})
    assert r4.status_code == 401
    assert r4.json()["error"]["code"] == "TOKEN_EXPIRED"

    # Also verify raw SQL expiry update (bypassing ORM identity map) is enforced immediately
    eval_resp2 = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Hyderabad", "budget": 500},
    )
    assert eval_resp2.status_code == 200
    tok2 = eval_resp2.json()["token"]
    me_id2 = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok2}"}).json()["id"]
    synthetic_user_ids.append(uuid.UUID(me_id2))

    row2 = db_session.execute(
        select(AuthToken).where(AuthToken.token_hash == hash_token(tok2))
    ).scalar_one()
    past_dt = datetime.now(timezone.utc) - timedelta(seconds=10)
    is_sqlite = db_session.bind is not None and db_session.bind.dialect.name == "sqlite"
    db_session.execute(
        text("UPDATE auth_tokens SET expires_at = :exp WHERE id = :id"),
        {"exp": past_dt.isoformat() if is_sqlite else past_dt, "id": row2.id.hex if is_sqlite else row2.id},
    )
    db_session.commit()

    r5 = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok2}"})
    assert r5.status_code == 401
    assert r5.json()["error"]["code"] == "TOKEN_EXPIRED"


def test_mandatory_eval_token_creates_fresh_isolated_users(
    client, db_session: Session, synthetic_user_ids: list[uuid.UUID]
):
    payload = {"diet": "veg", "allergens": [], "city": "Hyderabad", "budget": 500}
    r1 = client.post("/api/eval/token", json=payload)
    r2 = client.post("/api/eval/token", json=payload)
    assert r1.status_code == 200
    assert r2.status_code == 200

    t1, t2 = r1.json()["token"], r2.json()["token"]
    assert t1 != t2

    u1 = client.get("/api/auth/me", headers={"Authorization": f"Bearer {t1}"}).json()
    u2 = client.get("/api/auth/me", headers={"Authorization": f"Bearer {t2}"}).json()
    synthetic_user_ids.extend([uuid.UUID(u1["id"]), uuid.UUID(u2["id"])])

    assert u1["id"] != u2["id"]
    assert u1["is_eval_user"] is True
    assert u2["is_eval_user"] is True
    assert u1["profile"]["diet"] == "veg"
    assert u1["profile"]["allergens"] == []
    assert u1["profile"]["city"] == "Hyderabad"
    assert u1["profile"]["budget_paise"] == 50000

    # Each fresh user has their own isolated cart record
    c1 = db_session.execute(select(Cart).where(Cart.user_id == uuid.UUID(u1["id"]))).scalar_one()
    c2 = db_session.execute(select(Cart).where(Cart.user_id == uuid.UUID(u2["id"]))).scalar_one()
    assert c1.id != c2.id


def test_profile_update_isolation_and_confirmation_invalidation(
    client, db_session: Session, synthetic_user_ids: list[uuid.UUID]
):
    r1 = client.post(
        "/api/eval/token",
        json={"diet": "non_veg", "allergens": [], "city": "Mumbai", "budget": 1000},
    )
    r2 = client.post(
        "/api/eval/token",
        json={"diet": "jain", "allergens": ["gluten"], "city": "Delhi", "budget": 400},
    )
    t1, t2 = r1.json()["token"], r2.json()["token"]
    h1, h2 = {"Authorization": f"Bearer {t1}"}, {"Authorization": f"Bearer {t2}"}

    u1 = client.get("/api/auth/me", headers=h1).json()
    u2 = client.get("/api/auth/me", headers=h2).json()
    synthetic_user_ids.extend([uuid.UUID(u1["id"]), uuid.UUID(u2["id"])])
    assert u1["profile"]["diet"] == "nonveg"  # Alias normalized

    c1 = db_session.execute(select(Cart).where(Cart.user_id == uuid.UUID(u1["id"]))).scalar_one()
    c2 = db_session.execute(select(Cart).where(Cart.user_id == uuid.UUID(u2["id"]))).scalar_one()

    # Use unique UUID-based confirmation token hashes (safe for repeated runs on persistent DBs)
    conf1 = OrderConfirmation(
        user_id=uuid.UUID(u1["id"]),
        cart_id=c1.id,
        token_hash=hash_token(f"conf-{uuid.uuid4().hex}"),
        cart_snapshot_hash=f"snap-{uuid.uuid4().hex}",
        subtotal_paise=20000,
        tax_paise=1000,
        delivery_fee_paise=0,
        grand_total_paise=21000,
        requires_high_value_confirm=False,
        status="pending",
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
    )
    conf2 = OrderConfirmation(
        user_id=uuid.UUID(u2["id"]),
        cart_id=c2.id,
        token_hash=hash_token(f"conf-{uuid.uuid4().hex}"),
        cart_snapshot_hash=f"snap-{uuid.uuid4().hex}",
        subtotal_paise=20000,
        tax_paise=1000,
        delivery_fee_paise=0,
        grand_total_paise=21000,
        requires_high_value_confirm=False,
        status="pending",
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=5),
    )
    db_session.add_all([conf1, conf2])
    db_session.commit()

    # User 1 adds allergen -> invalidates ONLY User 1's pending confirmation
    upd = client.patch("/api/auth/me", headers=h1, json={"allergens": ["dairy"], "budget": 600})
    assert upd.status_code == 200
    assert upd.json()["profile"]["allergens"] == ["dairy"]
    assert upd.json()["profile"]["budget_paise"] == 60000

    db_session.refresh(conf1)
    db_session.refresh(conf2)
    assert conf1.status == "invalidated"
    assert conf2.status == "pending"

    # User 2's profile remains completely untouched
    u2_after = client.get("/api/auth/me", headers=h2).json()
    assert u2_after["profile"]["diet"] == "jain"
    assert u2_after["profile"]["allergens"] == ["gluten"]
    assert u2_after["profile"]["budget_paise"] == 40000


def test_profile_validation_rejects_invalid_values(
    client, synthetic_user_ids: list[uuid.UUID]
):
    assert client.post(
        "/api/eval/token",
        json={"diet": "keto", "allergens": [], "city": "Pune", "budget": 500},
    ).status_code == 422

    assert client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Pune", "budget": -100},
    ).status_code == 422

    assert client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Pune", "budget": 0},
    ).status_code == 422

    assert client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "   ", "budget": 500},
    ).status_code == 422

    # Valid eggetarian alias works and clear_budget clears budget cleanly
    tok = client.post(
        "/api/eval/token",
        json={"diet": "eggetarian", "allergens": ["groundnuts", "prawns"], "city": "bombay", "budget": 450},
    ).json()["token"]
    headers = {"Authorization": f"Bearer {tok}"}
    me = client.get("/api/auth/me", headers=headers).json()
    synthetic_user_ids.append(uuid.UUID(me["id"]))

    assert me["profile"]["diet"] == "egg"
    assert me["profile"]["allergens"] == ["peanut", "shellfish"]
    assert me["profile"]["city"] == "Mumbai"
    assert me["profile"]["budget_paise"] == 45000

    cleared = client.patch("/api/auth/me", headers=headers, json={"clear_budget": True})
    assert cleared.status_code == 200
    assert cleared.json()["profile"]["budget_paise"] is None
    assert cleared.json()["profile"]["budget_rupees"] is None
