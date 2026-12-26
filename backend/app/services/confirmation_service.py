"""Cryptographic single-use order confirmation token service."""

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json

from fastapi import status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import generate_secure_token, hash_token
from app.core.exceptions import AppError
from app.db.models import Cart, OrderConfirmation, User
from app.services.audit_service import log_security_event
from app.services.safety_service import PricingBreakdown


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def compute_cart_snapshot_hash(cart: Cart) -> str:
    """Compute canonical SHA-256 hash binding restaurant, dishes, quantities, and unit prices."""
    canonical = {
        "restaurant_id": cart.restaurant_id,
        "items": sorted(
            [
                [item.dish_id, item.quantity, item.dish.price_paise]
                for item in cart.items
            ],
            key=lambda row: row[0],
        ),
    }
    encoded = json.dumps(canonical, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def issue_confirmation(
    db: Session,
    *,
    user: User,
    cart: Cart,
    pricing: PricingBreakdown,
) -> tuple[str, OrderConfirmation]:
    """Invalidate older pending confirmations and mint a fresh CSPRNG single-use confirmation ID."""
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(seconds=settings.confirmation_ttl_seconds)

    db.execute(
        update(OrderConfirmation)
        .where(
            OrderConfirmation.user_id == user.id,
            OrderConfirmation.status == "pending",
        )
        .values(status="invalidated")
    )

    raw_confirmation_id = generate_secure_token(32)
    confirmation = OrderConfirmation(
        user_id=user.id,
        cart_id=cart.id,
        token_hash=hash_token(raw_confirmation_id),
        cart_snapshot_hash=compute_cart_snapshot_hash(cart),
        subtotal_paise=pricing.subtotal_paise,
        tax_paise=pricing.tax_paise,
        delivery_fee_paise=pricing.delivery_fee_paise,
        grand_total_paise=pricing.grand_total_paise,
        requires_high_value_confirm=pricing.requires_high_value_confirm,
        status="pending",
        expires_at=expires_at,
    )
    db.add(confirmation)
    db.flush()
    return raw_confirmation_id, confirmation


def lock_and_verify_confirmation(
    db: Session,
    *,
    user: User,
    cart: Cart,
    confirmation_id: str,
    current_pricing: PricingBreakdown,
    confirm_high_value: bool,
) -> OrderConfirmation:
    """Lock & verify confirmation token without consuming it yet (safe for high-value retry)."""
    cleaned = (confirmation_id or "").strip()
    if not cleaned:
        log_security_event(
            db,
            event_type="INVALID_CONFIRM",
            user_id=user.id,
            severity="warning",
            details={"reason": "empty_confirmation_id"},
        )
        db.commit()
        raise AppError(
            code="INVALID_CONFIRMATION",
            message="A valid confirmation_id from preview_order is required.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    stmt = (
        select(OrderConfirmation)
        .where(
            OrderConfirmation.token_hash == hash_token(cleaned),
            OrderConfirmation.user_id == user.id,
        )
        .execution_options(populate_existing=True)
    )
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()

    confirmation = db.execute(stmt).scalar_one_or_none()
    if confirmation is None:
        log_security_event(
            db,
            event_type="INVALID_CONFIRM",
            user_id=user.id,
            severity="warning",
            details={"reason": "not_found_or_foreign"},
        )
        db.commit()
        raise AppError(
            code="INVALID_CONFIRMATION",
            message="Confirmation ID is invalid.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    now = datetime.now(timezone.utc)
    if confirmation.status == "used":
        log_security_event(
            db,
            event_type="REPLAY_BLOCK",
            user_id=user.id,
            severity="critical",
            details={"confirmation_record_id": str(confirmation.id)},
        )
        db.commit()
        raise AppError(
            code="CONFIRMATION_ALREADY_USED",
            message="This confirmation ID has already been used. Call preview_order again.",
            status_code=status.HTTP_409_CONFLICT,
        )

    if confirmation.status == "invalidated":
        raise AppError(
            code="CONFIRMATION_INVALIDATED",
            message="This confirmation ID was invalidated due to cart or profile changes.",
            status_code=status.HTTP_409_CONFLICT,
        )

    if confirmation.status == "expired" or _as_utc(confirmation.expires_at) <= now:
        confirmation.status = "expired"
        log_security_event(
            db,
            event_type="INVALID_CONFIRM",
            user_id=user.id,
            severity="warning",
            details={"reason": "expired", "confirmation_record_id": str(confirmation.id)},
        )
        db.commit()
        raise AppError(
            code="CONFIRMATION_EXPIRED",
            message="This confirmation ID has expired. Call preview_order again.",
            status_code=status.HTTP_410_GONE,
        )

    current_snapshot_hash = compute_cart_snapshot_hash(cart)
    snapshot_matches = hmac.compare_digest(current_snapshot_hash, confirmation.cart_snapshot_hash)
    pricing_matches = (
        current_pricing.subtotal_paise == confirmation.subtotal_paise
        and current_pricing.tax_paise == confirmation.tax_paise
        and current_pricing.delivery_fee_paise == confirmation.delivery_fee_paise
        and current_pricing.grand_total_paise == confirmation.grand_total_paise
    )
    if not snapshot_matches or not pricing_matches:
        confirmation.status = "invalidated"
        log_security_event(
            db,
            event_type="CART_MODIFIED",
            user_id=user.id,
            severity="warning",
            details={"confirmation_record_id": str(confirmation.id)},
        )
        db.commit()
        raise AppError(
            code="CART_MODIFIED",
            message="Your cart or pricing changed since preview_order. Please preview again.",
            status_code=status.HTTP_409_CONFLICT,
        )

    requires_hv = confirmation.requires_high_value_confirm or current_pricing.requires_high_value_confirm
    if requires_hv and not confirm_high_value:
        log_security_event(
            db,
            event_type="HIGH_VALUE_GATE",
            user_id=user.id,
            severity="warning",
            details={
                "confirmation_record_id": str(confirmation.id),
                "grand_total_paise": current_pricing.grand_total_paise,
            },
        )
        db.commit()
        raise AppError(
            code="HIGH_VALUE_CONFIRMATION_REQUIRED",
            message=(
                f"Orders above ₹{get_settings().high_value_threshold_rupees} require additional "
                "explicit confirmation (confirm_high_value=true)."
            ),
            status_code=status.HTTP_400_BAD_REQUEST,
            details={
                "grand_total_paise": current_pricing.grand_total_paise,
                "threshold_paise": get_settings().high_value_threshold_paise,
                "requires_high_value_confirmation": True,
            },
        )

    return confirmation


def consume_confirmation_atomically(db: Session, confirmation: OrderConfirmation) -> None:
    """Atomically transition a pending unexpired confirmation to 'used' (rowcount must be 1)."""
    now = datetime.now(timezone.utc)
    result = db.execute(
        update(OrderConfirmation)
        .where(
            OrderConfirmation.id == confirmation.id,
            OrderConfirmation.status == "pending",
            OrderConfirmation.expires_at > now,
        )
        .values(status="used", used_at=now)
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        db.rollback()
        raise AppError(
            code="CONFIRMATION_ALREADY_USED",
            message="Confirmation ID could not be consumed (expired or already used).",
            status_code=status.HTTP_409_CONFLICT,
        )
    db.expire(confirmation)
