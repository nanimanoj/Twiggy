"""Razorpay Standard Checkout payment service with strict server-side verification & idempotency."""

from datetime import datetime, timezone
import hashlib
import hmac
from typing import Any, Protocol
import uuid

from fastapi import status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.core.config import get_settings
from app.core.constants import paise_to_rupees_float
from app.core.exceptions import AppError
from app.db.models import Order, OrderConfirmation, OrderItem, Payment, User
from app.services.audit_service import log_security_event
from app.services.confirmation_service import (
    consume_confirmation_atomically,
    lock_and_verify_confirmation,
)
from app.services.order_service import (
    _as_utc,
    _generate_order_number,
    _serialize_order,
    _validate_cart_for_checkout,
)


class RazorpayGatewayProtocol(Protocol):
    """Minimal protocol over the official `razorpay` client for clean DI & test mocking."""

    def create_order(self, *, amount_paise: int, currency: str, receipt: str, notes: dict[str, str]) -> dict[str, Any]: ...

    def fetch_payment(self, razorpay_payment_id: str) -> dict[str, Any]: ...


class OfficialRazorpayGateway:
    """Direct httpx adapter for Razorpay REST API (avoids legacy SDK/pkg_resources issues on Python 3.14)."""

    _BASE_URL = "https://api.razorpay.com/v1"

    def __init__(self, key_id: str, key_secret: str) -> None:
        if not key_id or not key_secret:
            raise AppError(
                code="PAYMENT_NOT_CONFIGURED",
                message="Razorpay Test Mode keys are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env.",
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        self._key_id = key_id
        self._key_secret = key_secret

    def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, str],
    ) -> dict[str, Any]:
        import httpx

        resp = httpx.post(
            f"{self._BASE_URL}/orders",
            auth=(self._key_id, self._key_secret),
            json={
                "amount": amount_paise,
                "currency": currency,
                "receipt": receipt[:40],
                "notes": notes,
            },
            timeout=15.0,
        )
        if resp.status_code not in (200, 201):
            err_desc = "Razorpay rejected order creation."
            try:
                err_json = resp.json()
                err_desc = str(err_json.get("error", {}).get("description") or err_desc)
            except Exception:
                pass
            raise AppError(
                code="PAYMENT_GATEWAY_ERROR",
                message=err_desc,
                status_code=status.HTTP_502_BAD_GATEWAY,
                details={"provider_status": resp.status_code},
            )
        return resp.json()

    def fetch_payment(self, razorpay_payment_id: str) -> dict[str, Any]:
        import httpx

        resp = httpx.get(
            f"{self._BASE_URL}/payments/{razorpay_payment_id}",
            auth=(self._key_id, self._key_secret),
            timeout=15.0,
        )
        if resp.status_code != 200:
            err_desc = "Could not verify payment status with Razorpay."
            try:
                err_json = resp.json()
                err_desc = str(err_json.get("error", {}).get("description") or err_desc)
            except Exception:
                pass
            raise AppError(
                code="PAYMENT_GATEWAY_ERROR",
                message=err_desc,
                status_code=status.HTTP_502_BAD_GATEWAY,
                details={"provider_status": resp.status_code},
            )
        return resp.json()


class DemoPaymentGateway:
    """Built-in sandbox payment gateway used when PAYMENT_MODE=demo."""

    def __init__(
        self,
        *,
        order_id: str = "",
        amount_paise: int = 0,
        method: str = "upi",
    ) -> None:
        self._order_id = order_id
        self._amount_paise = amount_paise
        self._method = method

    def create_order(
        self,
        *,
        amount_paise: int,
        currency: str,
        receipt: str,
        notes: dict[str, str],
    ) -> dict[str, Any]:
        return {
            "id": f"order_demo_{uuid.uuid4().hex[:14]}",
            "amount": amount_paise,
            "currency": currency,
            "receipt": receipt[:40],
            "status": "created",
        }

    def fetch_payment(self, razorpay_payment_id: str) -> dict[str, Any]:
        return {
            "id": razorpay_payment_id,
            "order_id": self._order_id,
            "amount": self._amount_paise,
            "currency": "INR",
            "status": "captured",
            "method": self._method,
        }


def get_razorpay_gateway() -> RazorpayGatewayProtocol:
    settings = get_settings()
    if settings.payment_mode == "demo":
        return DemoPaymentGateway()
    return OfficialRazorpayGateway(
        key_id=settings.razorpay_key_id.strip(),
        key_secret=settings.razorpay_key_secret.strip(),
    )


def _get_razorpay_secret_or_raise() -> tuple[str, str]:
    settings = get_settings()
    if settings.payment_mode == "demo":
        return "rzp_demo_local", settings.jwt_secret
    key_id = settings.razorpay_key_id.strip()
    key_secret = settings.razorpay_key_secret.strip()
    if not key_id or not key_secret:
        raise AppError(
            code="PAYMENT_NOT_CONFIGURED",
            message="Razorpay Test Mode keys are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )
    return key_id, key_secret


def compute_razorpay_signature(
    *,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    key_secret: str,
) -> str:
    """Compute Razorpay HMAC-SHA256 payment verification signature."""
    payload = f"{razorpay_order_id}|{razorpay_payment_id}".encode("utf-8")
    return hmac.new(key_secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()


def verify_razorpay_signature(
    *,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    razorpay_signature: str,
    key_secret: str,
) -> bool:
    expected = compute_razorpay_signature(
        razorpay_order_id=razorpay_order_id,
        razorpay_payment_id=razorpay_payment_id,
        key_secret=key_secret,
    )
    return hmac.compare_digest(expected, (razorpay_signature or "").strip())


def _serialize_payment_order_response(
    payment: Payment,
    *,
    key_id: str,
    raw_confirmation_id: str,
    confirmation: OrderConfirmation,
    user: User,
) -> dict[str, object]:
    return {
        "payment_id": str(payment.id),
        "razorpay_order_id": payment.razorpay_order_id,
        "razorpay_key_id": key_id,
        "amount_paise": payment.amount_paise,
        "amount_rupees": paise_to_rupees_float(payment.amount_paise),
        "currency": payment.currency,
        "status": payment.status,
        "high_value_confirmed": payment.high_value_confirmed,
        "confirmation_id": raw_confirmation_id,
        "expires_at": _as_utc(confirmation.expires_at).isoformat(),
        "prefill": {
            "name": user.full_name,
            "email": user.email,
        },
    }


def _find_owned_payment(db: Session, user_id: uuid.UUID, payment_id_str: str, *, for_update: bool = False) -> Payment:
    try:
        parsed_id = uuid.UUID(payment_id_str.strip())
    except ValueError as exc:
        raise AppError(
            code="PAYMENT_NOT_FOUND",
            message="Payment record not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        ) from exc

    stmt = (
        select(Payment)
        .where(Payment.id == parsed_id, Payment.user_id == user_id)
        .execution_options(populate_existing=True)
    )
    if for_update and db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()

    payment = db.execute(stmt).scalar_one_or_none()
    if payment is None:
        raise AppError(
            code="PAYMENT_NOT_FOUND",
            message="Payment record not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return payment


def create_payment_order(
    db: Session,
    user: User,
    *,
    confirmation_id: str,
    confirm_high_value: bool = False,
    delivery_address: str | None = None,
    gateway: RazorpayGatewayProtocol | None = None,
) -> dict[str, object]:
    """Create (or idempotently reuse) a Razorpay order for a valid, unconsumed confirmation.

    NEVER accepts an amount from the client and NEVER consumes the OrderConfirmation here.
    """
    key_id, _ = _get_razorpay_secret_or_raise()
    cart, restaurant, pricing, _, _ = _validate_cart_for_checkout(db, user)

    # Lock and verify confirmation WITHOUT consuming it
    confirmation = lock_and_verify_confirmation(
        db,
        user=user,
        cart=cart,
        confirmation_id=confirmation_id,
        current_pricing=pricing,
        confirm_high_value=confirm_high_value,
    )

    # Idempotency check: reuse existing payment order for this confirmation
    existing_stmt = (
        select(Payment)
        .where(Payment.confirmation_id == confirmation.id)
        .execution_options(populate_existing=True)
    )
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        existing_stmt = existing_stmt.with_for_update()
    existing = db.execute(existing_stmt).scalar_one_or_none()

    if existing is not None:
        if existing.status == "paid":
            raise AppError(
                code="PAYMENT_ALREADY_COMPLETED",
                message="This confirmation has already been paid.",
                status_code=status.HTTP_409_CONFLICT,
            )
        if existing.status in {"failed", "cancelled"}:
            # Allow retrying the same valid, unexpired confirmation on the same Razorpay order
            existing.status = "created"
            existing.failure_reason = None
            existing.high_value_confirmed = bool(
                pricing.requires_high_value_confirm and confirm_high_value
            )
            effective_addr = (
                delivery_address.strip() if delivery_address else None
            ) or user.profile.delivery_address
            existing.delivery_address = effective_addr
            db.commit()
        return _serialize_payment_order_response(
            existing,
            key_id=key_id,
            raw_confirmation_id=confirmation_id,
            confirmation=confirmation,
            user=user,
        )

    rzp = gateway or get_razorpay_gateway()
    receipt = f"tg-{str(confirmation.id).replace('-', '')[:24]}"
    try:
        rzp_order = rzp.create_order(
            amount_paise=pricing.grand_total_paise,
            currency="INR",
            receipt=receipt,
            notes={
                "user_id": str(user.id),
                "confirmation_record_id": str(confirmation.id),
                "restaurant_id": restaurant.id,
            },
        )
    except AppError:
        raise
    except Exception as exc:
        raise AppError(
            code="PAYMENT_GATEWAY_ERROR",
            message="Could not initialize payment order. Please try again.",
            status_code=status.HTTP_502_BAD_GATEWAY,
        ) from exc

    rzp_order_id = str(rzp_order.get("id") or "").strip()
    if not rzp_order_id:
        raise AppError(
            code="PAYMENT_GATEWAY_ERROR",
            message="Payment gateway returned an invalid order response.",
            status_code=status.HTTP_502_BAD_GATEWAY,
        )

    effective_address = (
        delivery_address.strip() if delivery_address else None
    ) or user.profile.delivery_address

    payment = Payment(
        user_id=user.id,
        confirmation_id=confirmation.id,
        razorpay_order_id=rzp_order_id,
        amount_paise=pricing.grand_total_paise,
        currency="INR",
        status="created",
        delivery_address=effective_address,
        high_value_confirmed=bool(pricing.requires_high_value_confirm and confirm_high_value),
    )
    db.add(payment)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        # Concurrent request already created the Payment row for this confirmation_id
        concurrent = db.execute(
            select(Payment).where(Payment.confirmation_id == confirmation.id)
        ).scalar_one_or_none()
        if concurrent is not None and concurrent.status != "paid":
            return _serialize_payment_order_response(
                concurrent,
                key_id=key_id,
                raw_confirmation_id=confirmation_id,
                confirmation=confirmation,
                user=user,
            )
        raise AppError(
            code="PAYMENT_CONFLICT",
            message="A payment order already exists for this confirmation.",
            status_code=status.HTTP_409_CONFLICT,
        )

    db.refresh(payment)
    return _serialize_payment_order_response(
        payment,
        key_id=key_id,
        raw_confirmation_id=confirmation_id,
        confirmation=confirmation,
        user=user,
    )


def demo_complete_payment(
    db: Session,
    user: User,
    *,
    payment_id: str,
    method: str = "upi",
) -> dict[str, object]:
    """Complete a payment in built-in demo mode using server-side HMAC verification."""
    settings = get_settings()
    if settings.payment_mode != "demo":
        raise AppError(
            code="DEMO_PAYMENT_DISABLED",
            message="Demo payment completion is only enabled when PAYMENT_MODE=demo.",
            status_code=status.HTTP_403_FORBIDDEN,
        )
    payment = _find_owned_payment(db, user.id, payment_id)
    rzp_payment_id = f"pay_demo_{uuid.uuid4().hex[:14]}"
    signature = compute_razorpay_signature(
        razorpay_order_id=payment.razorpay_order_id,
        razorpay_payment_id=rzp_payment_id,
        key_secret=settings.jwt_secret,
    )
    gateway = DemoPaymentGateway(
        order_id=payment.razorpay_order_id,
        amount_paise=payment.amount_paise,
        method=method,
    )
    return verify_and_complete_payment(
        db,
        user,
        payment_id=str(payment.id),
        razorpay_order_id=payment.razorpay_order_id,
        razorpay_payment_id=rzp_payment_id,
        razorpay_signature=signature,
        gateway=gateway,
    )


def verify_and_complete_payment(
    db: Session,
    user: User,
    *,
    payment_id: str,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    razorpay_signature: str,
    gateway: RazorpayGatewayProtocol | None = None,
) -> dict[str, object]:
    """Verify HMAC signature + server-fetched `captured` status, then atomically place order."""
    _, key_secret = _get_razorpay_secret_or_raise()
    payment = _find_owned_payment(db, user.id, payment_id, for_update=True)

    # Strict ID matching
    if payment.razorpay_order_id != razorpay_order_id.strip():
        log_security_event(
            db,
            event_type="PAYMENT_TAMPER_BLOCK",
            user_id=user.id,
            severity="critical",
            details={"reason": "razorpay_order_id_mismatch", "payment_id": str(payment.id)},
        )
        db.commit()
        raise AppError(
            code="PAYMENT_ORDER_MISMATCH",
            message="Razorpay order ID does not match this payment record.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    # Idempotency: repeated verify callbacks for an already-paid order return the existing order
    if payment.status == "paid" and payment.order_id is not None:
        if payment.razorpay_payment_id and payment.razorpay_payment_id != razorpay_payment_id.strip():
            raise AppError(
                code="PAYMENT_ID_MISMATCH",
                message="This order is already paid with a different payment ID.",
                status_code=status.HTTP_409_CONFLICT,
            )
        existing_order = db.execute(
            select(Order)
            .options(selectinload(Order.items), selectinload(Order.restaurant))
            .where(Order.id == payment.order_id, Order.user_id == user.id)
        ).scalar_one()
        return {
            "payment_id": str(payment.id),
            "status": payment.status,
            "method": payment.method,
            "order": _serialize_order(existing_order),
            "idempotent_replay": True,
        }

    # 1. Verify Razorpay HMAC-SHA256 signature (constant-time)
    if not verify_razorpay_signature(
        razorpay_order_id=payment.razorpay_order_id,
        razorpay_payment_id=razorpay_payment_id.strip(),
        razorpay_signature=razorpay_signature,
        key_secret=key_secret,
    ):
        payment.status = "failed"
        payment.failure_reason = "Invalid payment signature."
        log_security_event(
            db,
            event_type="PAYMENT_SIGNATURE_INVALID",
            user_id=user.id,
            severity="critical",
            details={"payment_id": str(payment.id), "razorpay_order_id": payment.razorpay_order_id},
        )
        db.commit()
        raise AppError(
            code="INVALID_PAYMENT_SIGNATURE",
            message="Payment signature verification failed. No order was created.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    # 2. Fetch trusted payment details from Razorpay server-side
    rzp = gateway or get_razorpay_gateway()
    try:
        remote_payment = rzp.fetch_payment(razorpay_payment_id.strip())
    except AppError:
        raise
    except Exception as exc:
        raise AppError(
            code="PAYMENT_VERIFICATION_UNAVAILABLE",
            message="Could not verify payment status with gateway. Please retry shortly.",
            status_code=status.HTTP_502_BAD_GATEWAY,
        ) from exc

    remote_status = str(remote_payment.get("status") or "").lower().strip()
    remote_amount = remote_payment.get("amount")
    remote_currency = str(remote_payment.get("currency") or "").upper().strip()
    remote_order_id = str(remote_payment.get("order_id") or "").strip()
    remote_payment_id = str(remote_payment.get("id") or "").strip()
    remote_method = str(remote_payment.get("method") or "").strip() or None

    # Validate exact payment ID, order ID, amount, and currency
    if (
        remote_payment_id != razorpay_payment_id.strip()
        or remote_order_id != payment.razorpay_order_id
        or remote_amount != payment.amount_paise
        or remote_currency != payment.currency.upper()
    ):
        payment.status = "failed"
        payment.failure_reason = "Payment attributes did not match the server order."
        log_security_event(
            db,
            event_type="PAYMENT_TAMPER_BLOCK",
            user_id=user.id,
            severity="critical",
            details={"payment_id": str(payment.id), "reason": "remote_attribute_mismatch"},
        )
        db.commit()
        raise AppError(
            code="PAYMENT_VERIFICATION_MISMATCH",
            message="Verified payment details do not match this order. No order was created.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    # Mandatory safeguard: ONLY `captured` is accepted; `authorized` alone is insufficient
    if remote_status != "captured":
        payment.status = "pending" if remote_status in {"created", "authorized", "pending"} else "failed"
        payment.failure_reason = f"Payment status is '{remote_status}', expected 'captured'."
        payment.method = remote_method
        db.commit()
        raise AppError(
            code="PAYMENT_NOT_CAPTURED",
            message=(
                f"Payment is not captured yet (status: {remote_status or 'unknown'}). "
                "Your order has not been placed and your cart is unchanged."
            ),
            status_code=status.HTTP_400_BAD_REQUEST,
            details={"gateway_status": remote_status},
        )

    # 3. Re-validate cart safety & budget + lock confirmation before consuming
    cart, restaurant, pricing, _, eta_mins = _validate_cart_for_checkout(db, user)
    if pricing.grand_total_paise != payment.amount_paise:
        payment.status = "failed"
        payment.failure_reason = "Cart total changed before payment verification completed."
        db.commit()
        raise AppError(
            code="CART_MODIFIED",
            message="Your cart total changed during payment. Please contact support for a refund check.",
            status_code=status.HTTP_409_CONFLICT,
        )

    conf_stmt = (
        select(OrderConfirmation)
        .where(
            OrderConfirmation.id == payment.confirmation_id,
            OrderConfirmation.user_id == user.id,
        )
        .execution_options(populate_existing=True)
    )
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        conf_stmt = conf_stmt.with_for_update()
    confirmation = db.execute(conf_stmt).scalar_one_or_none()
    if confirmation is None or confirmation.status == "used":
        raise AppError(
            code="CONFIRMATION_ALREADY_USED",
            message="This confirmation has already been used.",
            status_code=status.HTTP_409_CONFLICT,
        )

    if confirmation.requires_high_value_confirm and not payment.high_value_confirmed:
        raise AppError(
            code="HIGH_VALUE_CONFIRMATION_REQUIRED",
            message="High-value order confirmation (> ₹2,000) is required.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    # Atomically consume confirmation, create order snapshot, mark payment paid, clear cart
    consume_confirmation_atomically(db, confirmation)

    order = Order(
        order_number=_generate_order_number(),
        user_id=user.id,
        restaurant_id=restaurant.id,
        confirmation_id=confirmation.id,
        status="PLACED",
        subtotal_paise=pricing.subtotal_paise,
        tax_paise=pricing.tax_paise,
        delivery_fee_paise=pricing.delivery_fee_paise,
        grand_total_paise=pricing.grand_total_paise,
        high_value_confirmed=payment.high_value_confirmed,
        delivery_city=user.profile.city,
        delivery_address=payment.delivery_address or user.profile.delivery_address,
        estimated_delivery_mins=eta_mins,
    )
    for item in sorted(cart.items, key=lambda i: i.dish_id):
        dish = item.dish
        order.items.append(
            OrderItem(
                dish_id=dish.id,
                dish_name_snapshot=dish.name,
                dish_veg_type_snapshot=dish.veg_type,
                dish_jain_friendly_snapshot=dish.jain_friendly,
                dish_allergens_snapshot=None if dish.allergens is None else list(dish.allergens),
                unit_price_paise_snapshot=dish.price_paise,
                quantity=item.quantity,
                line_total_paise=dish.price_paise * item.quantity,
            )
        )

    db.add(order)
    db.flush()

    payment.razorpay_payment_id = remote_payment_id
    payment.razorpay_signature = razorpay_signature.strip()
    payment.method = remote_method
    payment.status = "paid"
    payment.order_id = order.id
    payment.failure_reason = None
    payment.verified_at = datetime.now(timezone.utc)

    for cart_item in list(cart.items):
        db.delete(cart_item)
    cart.items.clear()
    cart.restaurant_id = None
    cart.version += 1

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise AppError(
            code="PAYMENT_ALREADY_PROCESSED",
            message="Payment verification already completed for this order.",
            status_code=status.HTTP_409_CONFLICT,
        ) from exc
    db.expire(cart)

    reloaded = db.execute(
        select(Order)
        .options(selectinload(Order.items), selectinload(Order.restaurant))
        .where(Order.id == order.id, Order.user_id == user.id)
    ).scalar_one()
    return {
        "payment_id": str(payment.id),
        "status": payment.status,
        "method": payment.method,
        "order": _serialize_order(reloaded),
        "idempotent_replay": False,
    }


def record_client_payment_outcome(
    db: Session,
    user: User,
    *,
    payment_id: str,
    outcome_status: str,
    reason: str | None = None,
) -> dict[str, object]:
    """Record client-reported `failed` or `cancelled` status. NEVER allows marking `paid`."""
    if outcome_status not in {"failed", "cancelled"}:
        raise AppError(
            code="INVALID_PAYMENT_STATUS",
            message="Only 'failed' or 'cancelled' can be reported from the client.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    payment = _find_owned_payment(db, user.id, payment_id, for_update=True)
    if payment.status == "paid":
        raise AppError(
            code="PAYMENT_ALREADY_COMPLETED",
            message="A verified paid payment cannot be marked failed or cancelled.",
            status_code=status.HTTP_409_CONFLICT,
        )

    payment.status = outcome_status
    payment.failure_reason = reason.strip()[:300] if reason and reason.strip() else None
    db.commit()
    db.refresh(payment)
    return _serialize_payment_status(payment)


def _serialize_payment_status(payment: Payment) -> dict[str, object]:
    return {
        "payment_id": str(payment.id),
        "razorpay_order_id": payment.razorpay_order_id,
        "razorpay_payment_id": payment.razorpay_payment_id,
        "order_id": str(payment.order_id) if payment.order_id else None,
        "amount_paise": payment.amount_paise,
        "amount_rupees": paise_to_rupees_float(payment.amount_paise),
        "currency": payment.currency,
        "method": payment.method,
        "status": payment.status,
        "failure_reason": payment.failure_reason,
        "created_at": _as_utc(payment.created_at).isoformat(),
        "verified_at": _as_utc(payment.verified_at).isoformat() if payment.verified_at else None,
    }


def get_payment_status(db: Session, user: User, payment_id: str) -> dict[str, object]:
    payment = _find_owned_payment(db, user.id, payment_id)
    return _serialize_payment_status(payment)


def list_user_payments(
    db: Session,
    user: User,
    *,
    limit: int = 20,
    offset: int = 0,
) -> dict[str, object]:
    """Return user-isolated payment history ordered newest first."""
    capped = max(1, min(limit, 50))
    safe_offset = max(0, offset)
    rows = db.scalars(
        select(Payment)
        .where(Payment.user_id == user.id)
        .order_by(Payment.created_at.desc())
        .offset(safe_offset)
        .limit(capped)
    ).all()
    return {
        "payments": [_serialize_payment_status(p) for p in rows],
        "limit": capped,
        "offset": safe_offset,
    }


def verify_razorpay_webhook_signature(
    *,
    raw_body: bytes,
    signature_header: str,
    webhook_secret: str,
) -> bool:
    """Verify Razorpay `X-Razorpay-Signature` HMAC-SHA256 digest over raw request body."""
    expected = hmac.new(
        webhook_secret.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(expected, (signature_header or "").strip())


def handle_razorpay_webhook(
    db: Session,
    *,
    raw_body: bytes,
    signature_header: str,
    payload: dict[str, Any],
) -> dict[str, object]:
    """Verify and process Razorpay webhook events idempotently (never creates duplicate orders)."""
    settings = get_settings()
    webhook_secret = settings.razorpay_webhook_secret.strip()
    if not webhook_secret:
        raise AppError(
            code="WEBHOOK_NOT_CONFIGURED",
            message="RAZORPAY_WEBHOOK_SECRET is not configured on the server.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    if not verify_razorpay_webhook_signature(
        raw_body=raw_body,
        signature_header=signature_header,
        webhook_secret=webhook_secret,
    ):
        raise AppError(
            code="INVALID_WEBHOOK_SIGNATURE",
            message="Invalid Razorpay webhook signature.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    event_name = str(payload.get("event", "")).strip()
    entity = (
        payload.get("payload", {})
        .get("payment", {})
        .get("entity", {})
    )
    if not isinstance(entity, dict):
        return {"received": True, "event": event_name, "processed": False}

    razorpay_order_id = str(entity.get("order_id", "")).strip()
    razorpay_payment_id = str(entity.get("id", "")).strip()
    if not razorpay_order_id:
        return {"received": True, "event": event_name, "processed": False}

    payment = db.execute(
        select(Payment).where(Payment.razorpay_order_id == razorpay_order_id)
    ).scalar_one_or_none()
    if payment is None:
        return {"received": True, "event": event_name, "processed": False, "reason": "payment_not_found"}

    # Already finalized as paid — idempotent ack
    if payment.status == "paid":
        return {
            "received": True,
            "event": event_name,
            "processed": True,
            "idempotent": True,
            "payment_id": str(payment.id),
            "status": payment.status,
        }

    if event_name == "payment.failed":
        payment.status = "failed"
        payment.failure_reason = str(entity.get("error_description", "Payment failed via webhook"))[:300]
        if razorpay_payment_id and not payment.razorpay_payment_id:
            payment.razorpay_payment_id = razorpay_payment_id
        db.commit()
        return {
            "received": True,
            "event": event_name,
            "processed": True,
            "payment_id": str(payment.id),
            "status": payment.status,
        }

    if event_name == "payment.captured":
        remote_status = str(entity.get("status", "")).lower()
        remote_amount = entity.get("amount")
        remote_currency = str(entity.get("currency", "")).upper()
        if (
            remote_status == "captured"
            and remote_amount == payment.amount_paise
            and remote_currency == payment.currency.upper()
        ):
            payment.razorpay_payment_id = razorpay_payment_id or payment.razorpay_payment_id
            payment.method = str(entity.get("method", ""))[:32] or payment.method
            payment.verified_at = payment.verified_at or datetime.now(timezone.utc)
            payment.status = "paid" if payment.order_id is not None else "pending"
            db.commit()
            return {
                "received": True,
                "event": event_name,
                "processed": True,
                "payment_id": str(payment.id),
                "status": payment.status,
            }

    return {"received": True, "event": event_name, "processed": False}
