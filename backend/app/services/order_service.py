"""Order preview, atomic placement, simulated lifecycle tracking, and cancellation services."""

from datetime import datetime, timedelta, timezone
import secrets
import uuid

from fastapi import status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.core.config import get_settings
from app.core.constants import paise_to_rupees_float
from app.core.exceptions import AppError
from app.db.models import Order, OrderItem, OrderLiveLocation, Restaurant, User
from app.services.audit_service import log_security_event
from app.services.cart_service import get_or_create_cart
from app.services.confirmation_service import (
    consume_confirmation_atomically,
    issue_confirmation,
    lock_and_verify_confirmation,
)
from app.services.safety_service import (
    CITY_CENTER_COORDS,
    compute_eta_minutes,
    compute_pricing,
    evaluate_budget,
    evaluate_dish_safety,
    haversine_km,
)

# Deterministic simulated lifecycle milestones (seconds elapsed since placed_at)
LIFECYCLE_MILESTONES: tuple[tuple[int, str], ...] = (
    (0, "PLACED"),
    (60, "CONFIRMED"),
    (180, "PREPARING"),
    (360, "READY_FOR_PICKUP"),
    (480, "OUT_FOR_DELIVERY"),
    (900, "DELIVERED"),
)

CANCELLABLE_STATUSES = frozenset({"PLACED", "CONFIRMED"})

OUT_FOR_DELIVERY_START_SECS = 480
DELIVERED_SECS = 900


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _compute_live_status_and_timeline(
    order: Order,
    *,
    now: datetime | None = None,
) -> tuple[str, list[dict[str, str]], bool, int]:
    """Compute simulated order status, timeline, cancellability, and remaining ETA minutes."""
    current = now or datetime.now(timezone.utc)
    placed_at = _as_utc(order.placed_at)

    if order.status == "CANCELLED":
        timeline = [{"status": "PLACED", "timestamp": placed_at.isoformat()}]
        if order.cancelled_at is not None:
            timeline.append({"status": "CANCELLED", "timestamp": _as_utc(order.cancelled_at).isoformat()})
        return "CANCELLED", timeline, False, 0

    elapsed_secs = max(0, (current - placed_at).total_seconds())
    live_status = "PLACED"
    timeline: list[dict[str, str]] = []
    for threshold_secs, stage in LIFECYCLE_MILESTONES:
        if elapsed_secs >= threshold_secs:
            live_status = stage
            stage_ts = placed_at + timedelta(seconds=threshold_secs)
            timeline.append({"status": stage, "timestamp": stage_ts.isoformat()})

    # Never downgrade below the explicitly persisted status
    stage_order = {stage: idx for idx, (_, stage) in enumerate(LIFECYCLE_MILESTONES)}
    if stage_order.get(order.status, 0) > stage_order.get(live_status, 0):
        live_status = order.status

    can_cancel = live_status in CANCELLABLE_STATUSES
    if live_status == "DELIVERED":
        remaining_eta = 0
    else:
        remaining_eta = max(1, order.estimated_delivery_mins - int(elapsed_secs // 60))

    return live_status, timeline, can_cancel, remaining_eta


def _validate_cart_for_checkout(db: Session, user: User):
    cart = get_or_create_cart(db, user.id)
    if not cart.items or not cart.restaurant_id:
        raise AppError(
            code="EMPTY_CART",
            message="Your cart is empty. Add safe dishes before previewing or placing an order.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    restaurant = db.get(Restaurant, cart.restaurant_id)
    if restaurant is None:
        raise AppError(
            code="RESTAURANT_NOT_FOUND",
            message="Restaurant for this cart no longer exists.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    subtotal_paise = 0
    prep_times: list[int] = []
    for item in sorted(cart.items, key=lambda i: i.dish_id):
        dish = item.dish
        safety = evaluate_dish_safety(user.profile, dish, restaurant)
        if not safety.is_safe:
            event_map = {
                "RESTAURANT_CLOSED": "CLOSED_RESTAURANT_BLOCK",
                "DIETARY_VIOLATION": "DIET_BLOCK",
                "ALLERGEN_VIOLATION": "ALLERGEN_BLOCK",
                "ALLERGEN_UNVERIFIED": "ALLERGEN_UNVERIFIED",
            }
            log_security_event(
                db,
                event_type=event_map.get(safety.primary_error_code or "", "SAFETY_BLOCK"),
                user_id=user.id,
                severity="critical" if "ALLERGEN" in (safety.primary_error_code or "") else "warning",
                details={
                    "dish_id": dish.id,
                    "restaurant_id": restaurant.id,
                    "reasons": safety.blocked_reasons,
                },
            )
            db.commit()
            raise AppError(
                code=safety.primary_error_code or "SAFETY_VIOLATION",
                message=safety.primary_message or "Cart contains an unsafe item.",
                status_code=status.HTTP_400_BAD_REQUEST,
                details={
                    "dish_id": dish.id,
                    "blocked_reasons": safety.blocked_reasons,
                    "blocked_allergens": safety.blocked_allergens,
                },
            )
        subtotal_paise += dish.price_paise * item.quantity
        prep_times.append(dish.prep_minutes)

    pricing = compute_pricing(subtotal_paise)
    budget_info = evaluate_budget(user.profile, pricing.grand_total_paise)
    if not budget_info["within_budget"]:
        log_security_event(
            db,
            event_type="BUDGET_BLOCK",
            user_id=user.id,
            severity="warning",
            details={
                "action": "checkout",
                "grand_total_paise": pricing.grand_total_paise,
                "budget_paise": user.profile.budget_paise,
                "requires_high_value_confirmation": pricing.requires_high_value_confirm,
            },
        )
        db.commit()
        message = (
            f"Order total ₹{paise_to_rupees_float(pricing.grand_total_paise):.2f} exceeds "
            f"your budget of ₹{budget_info['limit_rupees']:.2f} "
            f"(over by ₹{budget_info['overage_rupees']:.2f})."
        )
        if pricing.requires_high_value_confirm:
            message += (
                f" Additionally, orders above ₹{get_settings().high_value_threshold_rupees} "
                "require extra high-value confirmation."
            )
        raise AppError(
            code="BUDGET_EXCEEDED",
            message=message,
            status_code=status.HTTP_400_BAD_REQUEST,
            details={"pricing": pricing.to_dict(), "budget": budget_info},
        )

    eta_mins = compute_eta_minutes(restaurant, prep_times)
    return cart, restaurant, pricing, budget_info, eta_mins


def preview_order(
    db: Session,
    user: User,
    *,
    delivery_address: str | None = None,
) -> dict[str, object]:
    """Re-validate cart, compute exact totals & ETA, and issue a single-use confirmation ID."""
    cart, restaurant, pricing, budget_info, eta_mins = _validate_cart_for_checkout(db, user)
    raw_confirmation_id, confirmation = issue_confirmation(
        db,
        user=user,
        cart=cart,
        pricing=pricing,
    )
    db.commit()

    settings = get_settings()
    items_snapshot = [
        {
            "dish_id": item.dish_id,
            "name": item.dish.name,
            "veg_type": item.dish.veg_type,
            "jain_friendly": item.dish.jain_friendly,
            "allergens": None if item.dish.allergens is None else list(item.dish.allergens),
            "quantity": item.quantity,
            "unit_price_paise": item.dish.price_paise,
            "unit_price_rupees": paise_to_rupees_float(item.dish.price_paise),
            "line_total_paise": item.dish.price_paise * item.quantity,
            "line_total_rupees": paise_to_rupees_float(item.dish.price_paise * item.quantity),
        }
        for item in sorted(cart.items, key=lambda i: i.dish_id)
    ]

    effective_address = (delivery_address.strip() if delivery_address else None) or user.profile.delivery_address
    msg = (
        f"Review your order and submit confirmation_id within {settings.confirmation_ttl_seconds}s to place it."
    )
    if pricing.requires_high_value_confirm:
        msg = (
            f"HIGH-VALUE ORDER (> ₹{settings.high_value_threshold_rupees}): "
            "explicitly confirm with confirm_high_value=true."
        )

    return {
        "confirmation_id": raw_confirmation_id,
        "expires_at": _as_utc(confirmation.expires_at).isoformat(),
        "expires_in_seconds": settings.confirmation_ttl_seconds,
        "restaurant": {
            "id": restaurant.id,
            "name": restaurant.name,
            "city": restaurant.city,
            "estimated_delivery_mins": eta_mins,
        },
        "delivery_city": user.profile.city,
        "delivery_address": effective_address,
        "items": items_snapshot,
        "pricing": pricing.to_dict(),
        "budget": budget_info,
        "within_budget": bool(budget_info["within_budget"]),
        "requires_high_value_confirmation": pricing.requires_high_value_confirm,
        "message": msg,
    }


def _generate_order_number() -> str:
    date_part = datetime.now(timezone.utc).strftime("%Y%m%d")
    suffix = secrets.token_hex(3).upper()
    return f"TG-{date_part}-{suffix}"


def _serialize_order(order: Order, *, now: datetime | None = None) -> dict[str, object]:
    live_status, timeline, can_cancel, remaining_eta = _compute_live_status_and_timeline(
        order, now=now
    )
    return {
        "order_id": str(order.id),
        "order_number": order.order_number,
        "restaurant_id": order.restaurant_id,
        "restaurant_name": order.restaurant.name if order.restaurant else None,
        "status": live_status,
        "stored_status": order.status,
        "can_cancel": can_cancel,
        "estimated_delivery_mins": remaining_eta,
        "subtotal_paise": order.subtotal_paise,
        "subtotal_rupees": paise_to_rupees_float(order.subtotal_paise),
        "tax_paise": order.tax_paise,
        "tax_rupees": paise_to_rupees_float(order.tax_paise),
        "delivery_fee_paise": order.delivery_fee_paise,
        "delivery_fee_rupees": paise_to_rupees_float(order.delivery_fee_paise),
        "grand_total_paise": order.grand_total_paise,
        "grand_total_rupees": paise_to_rupees_float(order.grand_total_paise),
        "high_value_confirmed": order.high_value_confirmed,
        "delivery_city": order.delivery_city,
        "delivery_address": order.delivery_address,
        "placed_at": _as_utc(order.placed_at).isoformat(),
        "cancelled_at": None if order.cancelled_at is None else _as_utc(order.cancelled_at).isoformat(),
        "cancel_reason": order.cancel_reason,
        "timeline": timeline,
        "items": [
            {
                "dish_id": item.dish_id,
                "name": item.dish_name_snapshot,
                "veg_type": item.dish_veg_type_snapshot,
                "jain_friendly": item.dish_jain_friendly_snapshot,
                "allergens": None
                if item.dish_allergens_snapshot is None
                else list(item.dish_allergens_snapshot),
                "unit_price_paise": item.unit_price_paise_snapshot,
                "unit_price_rupees": paise_to_rupees_float(item.unit_price_paise_snapshot),
                "quantity": item.quantity,
                "line_total_paise": item.line_total_paise,
                "line_total_rupees": paise_to_rupees_float(item.line_total_paise),
            }
            for item in sorted(order.items, key=lambda i: i.dish_id)
        ],
    }


def place_order(
    db: Session,
    user: User,
    *,
    confirmation_id: str,
    confirm_high_value: bool = False,
    delivery_address: str | None = None,
) -> dict[str, object]:
    """Verify safety, budget, confirmation token, and high-value gate, then atomically place order."""
    cart, restaurant, pricing, _, eta_mins = _validate_cart_for_checkout(db, user)

    confirmation = lock_and_verify_confirmation(
        db,
        user=user,
        cart=cart,
        confirmation_id=confirmation_id,
        current_pricing=pricing,
        confirm_high_value=confirm_high_value,
    )

    consume_confirmation_atomically(db, confirmation)

    effective_address = (delivery_address.strip() if delivery_address else None) or user.profile.delivery_address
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
        high_value_confirmed=bool(pricing.requires_high_value_confirm and confirm_high_value),
        delivery_city=user.profile.city,
        delivery_address=effective_address,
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
            code="CONFIRMATION_ALREADY_USED",
            message="This confirmation ID has already been used.",
            status_code=status.HTTP_409_CONFLICT,
        ) from exc
    db.expire(cart)

    reloaded = db.execute(
        select(Order)
        .options(selectinload(Order.items), selectinload(Order.restaurant))
        .where(Order.id == order.id, Order.user_id == user.id)
    ).scalar_one()
    return _serialize_order(reloaded)


def _find_owned_order(db: Session, user_id: uuid.UUID, order_ref: str) -> Order:
    cleaned = order_ref.strip()
    stmt = (
        select(Order)
        .options(selectinload(Order.items), selectinload(Order.restaurant))
        .where(Order.user_id == user_id)
    )
    try:
        parsed_uuid = uuid.UUID(cleaned)
        stmt = stmt.where(Order.id == parsed_uuid)
    except ValueError:
        stmt = stmt.where(Order.order_number == cleaned)

    order = db.execute(stmt).scalar_one_or_none()
    if order is None:
        raise AppError(
            code="ORDER_NOT_FOUND",
            message="Order not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return order


def list_orders(
    db: Session,
    user: User,
    *,
    limit: int = 20,
    offset: int = 0,
) -> dict[str, object]:
    capped = max(1, min(limit, 50))
    safe_offset = max(0, offset)
    orders = db.scalars(
        select(Order)
        .options(selectinload(Order.items), selectinload(Order.restaurant))
        .where(Order.user_id == user.id)
        .order_by(Order.placed_at.desc())
        .offset(safe_offset)
        .limit(capped)
    ).all()
    return {
        "orders": [_serialize_order(o) for o in orders],
        "limit": capped,
        "offset": safe_offset,
    }


def track_order(db: Session, user: User, order_ref: str) -> dict[str, object]:
    order = _find_owned_order(db, user.id, order_ref)
    return _serialize_order(order)


def get_order_tracking(
    db: Session,
    user: User,
    order_ref: str,
    *,
    now: datetime | None = None,
) -> dict[str, object]:
    """Return clearly labelled simulated live tracking coordinates, progress, and ETA."""
    order = _find_owned_order(db, user.id, order_ref)
    current = now or datetime.now(timezone.utc)
    serialized = _serialize_order(order, now=current)

    restaurant = order.restaurant
    if restaurant is None:
        raise AppError(
            code="RESTAURANT_NOT_FOUND",
            message="Restaurant coordinates are unavailable for this order.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    rest_lat = float(restaurant.lat)
    rest_lng = float(restaurant.lng)
    dest_lat, dest_lng = CITY_CENTER_COORDS.get(order.delivery_city, (rest_lat, rest_lng))
    is_city_center_approx = order.delivery_city in CITY_CENTER_COORDS

    placed_at = _as_utc(order.placed_at)
    elapsed_secs = max(0.0, (current - placed_at).total_seconds())
    live_status = str(serialized["status"])

    route_distance_km = round(haversine_km(rest_lat, rest_lng, dest_lat, dest_lng), 2)

    live_loc = db.execute(
        select(OrderLiveLocation).where(OrderLiveLocation.order_id == order.id)
    ).scalar_one_or_none()

    if live_loc is not None:
        partner_lat = round(float(live_loc.lat), 6)
        partner_lng = round(float(live_loc.lng), 6)
        remaining_distance_km = (
            0.0 if live_status == "DELIVERED" else round(haversine_km(partner_lat, partner_lng, dest_lat, dest_lng), 2)
        )
        if route_distance_km > 0:
            progress_ratio = min(1.0, max(0.0, 1.0 - (remaining_distance_km / route_distance_km)))
        else:
            progress_ratio = 1.0 if live_status == "DELIVERED" else 0.0
        tracking_mode = "live_gps"
        disclaimer = "Live GPS coordinates are being received for this order."
        partner_payload: dict[str, object] = {
            "name": live_loc.partner_name or "Live Delivery Partner",
            "vehicle": live_loc.vehicle or "GPS-Tracked Vehicle",
            "lat": partner_lat,
            "lng": partner_lng,
            "progress_ratio": round(progress_ratio, 4),
            "is_simulated": False,
            "accuracy_m": float(live_loc.accuracy_m) if live_loc.accuracy_m is not None else None,
            "heading": float(live_loc.heading) if live_loc.heading is not None else None,
            "speed_kmh": float(live_loc.speed_kmh) if live_loc.speed_kmh is not None else None,
            "updated_at": _as_utc(live_loc.updated_at).isoformat(),
        }
    else:
        if live_status == "DELIVERED":
            progress_ratio = 1.0
        elif live_status == "OUT_FOR_DELIVERY":
            span = max(1, DELIVERED_SECS - OUT_FOR_DELIVERY_START_SECS)
            progress_ratio = min(1.0, max(0.0, (elapsed_secs - OUT_FOR_DELIVERY_START_SECS) / span))
        else:
            progress_ratio = 0.0

        partner_lat = round(rest_lat + (dest_lat - rest_lat) * progress_ratio, 6)
        partner_lng = round(rest_lng + (dest_lng - rest_lng) * progress_ratio, 6)
        remaining_distance_km = (
            0.0 if live_status == "DELIVERED" else round(route_distance_km * (1.0 - progress_ratio), 2)
        )
        tracking_mode = "simulated"
        disclaimer = (
            "Simulated tracking for demonstration — approximate city-center route, not live GPS data."
        )
        partner_payload = {
            "name": "Simulated Genie Rider",
            "vehicle": "Electric Scooter",
            "lat": partner_lat,
            "lng": partner_lng,
            "progress_ratio": round(progress_ratio, 4),
            "is_simulated": True,
            "accuracy_m": None,
            "heading": None,
            "speed_kmh": None,
            "updated_at": None,
        }

    next_milestone: str | None = None
    next_milestone_in_seconds: int | None = None
    if live_status not in {"DELIVERED", "CANCELLED"}:
        for threshold_secs, stage in LIFECYCLE_MILESTONES:
            if elapsed_secs < threshold_secs:
                next_milestone = stage
                next_milestone_in_seconds = max(1, int(threshold_secs - elapsed_secs))
                break

    return {
        **serialized,
        "tracking_mode": tracking_mode,
        "disclaimer": disclaimer,
        "restaurant": {
            "id": restaurant.id,
            "name": restaurant.name,
            "city": restaurant.city,
            "lat": rest_lat,
            "lng": rest_lng,
        },
        "destination": {
            "city": order.delivery_city,
            "address": order.delivery_address,
            "lat": float(dest_lat),
            "lng": float(dest_lng),
            "is_city_center_approx": is_city_center_approx,
        },
        "partner": partner_payload,
        "route_distance_km": route_distance_km,
        "remaining_distance_km": remaining_distance_km,
        "next_milestone": next_milestone,
        "next_milestone_in_seconds": next_milestone_in_seconds,
    }


def update_order_live_location(
    db: Session,
    user: User,
    order_ref: str,
    *,
    lat: float,
    lng: float,
    accuracy_m: float | None = None,
    heading: float | None = None,
    speed_kmh: float | None = None,
    partner_name: str | None = None,
    vehicle: str | None = None,
) -> dict[str, object]:
    """Upsert real-time GPS coordinates pushed for an order and return refreshed tracking."""
    order = _find_owned_order(db, user.id, order_ref)
    if order.status == "CANCELLED":
        raise AppError(
            code="ORDER_CANCELLED",
            message="Cannot update live GPS location for a cancelled order.",
            status_code=status.HTTP_409_CONFLICT,
        )

    now = datetime.now(timezone.utc)
    existing = db.execute(
        select(OrderLiveLocation).where(OrderLiveLocation.order_id == order.id)
    ).scalar_one_or_none()

    cleaned_name = partner_name.strip()[:120] if partner_name and partner_name.strip() else None
    cleaned_vehicle = vehicle.strip()[:120] if vehicle and vehicle.strip() else None

    if existing is None:
        existing = OrderLiveLocation(
            order_id=order.id,
            lat=lat,
            lng=lng,
            accuracy_m=accuracy_m,
            heading=heading,
            speed_kmh=speed_kmh,
            partner_name=cleaned_name,
            vehicle=cleaned_vehicle,
            updated_at=now,
        )
        db.add(existing)
    else:
        existing.lat = lat
        existing.lng = lng
        existing.accuracy_m = accuracy_m
        existing.heading = heading
        existing.speed_kmh = speed_kmh
        if cleaned_name is not None:
            existing.partner_name = cleaned_name
        if cleaned_vehicle is not None:
            existing.vehicle = cleaned_vehicle
        existing.updated_at = now

    db.commit()
    return get_order_tracking(db, user, order_ref, now=now)


def cancel_order(
    db: Session,
    user: User,
    order_ref: str,
    *,
    reason: str | None = None,
) -> dict[str, object]:
    order = _find_owned_order(db, user.id, order_ref)
    live_status, _, can_cancel, _ = _compute_live_status_and_timeline(order)

    if order.status == "CANCELLED":
        raise AppError(
            code="ORDER_ALREADY_CANCELLED",
            message="This order has already been cancelled.",
            status_code=status.HTTP_409_CONFLICT,
        )

    if not can_cancel:
        raise AppError(
            code="ORDER_NOT_CANCELLABLE",
            message=f"Order cannot be cancelled once it is in '{live_status}' state.",
            status_code=status.HTTP_409_CONFLICT,
            details={"current_status": live_status},
        )

    order.status = "CANCELLED"
    order.cancelled_at = datetime.now(timezone.utc)
    order.cancel_reason = reason.strip()[:300] if reason and reason.strip() else None
    db.commit()

    result = _serialize_order(order)
    result["refund_status"] = "INITIATED"
    return result
