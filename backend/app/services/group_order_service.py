"""Shared group food ordering service with expiring invites and per-member safety checks."""

from datetime import datetime, timedelta, timezone
import secrets
import uuid

from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.constants import paise_to_rupees_float
from app.core.exceptions import AppError
from app.db.models import Dish, GroupOrder, GroupOrderItem, GroupOrderMember, Restaurant, User
from app.services.safety_service import compute_pricing, evaluate_dish_safety


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _load_group_for_member(db: Session, group_id_str: str, user_id: uuid.UUID) -> GroupOrder:
    try:
        gid = uuid.UUID(group_id_str.strip())
    except ValueError as exc:
        raise AppError(
            code="GROUP_NOT_FOUND",
            message="Group order not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        ) from exc

    group = db.execute(
        select(GroupOrder)
        .options(
            selectinload(GroupOrder.members).selectinload(GroupOrderMember.user),
            selectinload(GroupOrder.items).selectinload(GroupOrderItem.dish),
            selectinload(GroupOrder.items).selectinload(GroupOrderItem.user),
        )
        .where(GroupOrder.id == gid)
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if group is None:
        raise AppError(
            code="GROUP_NOT_FOUND",
            message="Group order not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    member_ids = {m.user_id for m in group.members}
    if user_id != group.owner_user_id and user_id not in member_ids:
        raise AppError(
            code="GROUP_ACCESS_DENIED",
            message="You are not a member of this group order.",
            status_code=status.HTTP_403_FORBIDDEN,
        )
    return group


def _serialize_group(db: Session, group: GroupOrder) -> dict[str, object]:
    restaurant = db.get(Restaurant, group.restaurant_id) if group.restaurant_id else None
    subtotal_paise = sum(item.dish.price_paise * item.quantity for item in group.items)
    pricing = compute_pricing(subtotal_paise) if subtotal_paise > 0 else None

    by_user: dict[str, dict[str, object]] = {}
    for member in group.members:
        uid = str(member.user_id)
        by_user[uid] = {
            "user_id": uid,
            "full_name": member.user.full_name,
            "is_owner": member.user_id == group.owner_user_id,
            "items": [],
            "subtotal_paise": 0,
            "subtotal_rupees": 0.0,
        }

    for item in sorted(group.items, key=lambda i: i.created_at):
        uid = str(item.user_id)
        bucket = by_user.setdefault(
            uid,
            {
                "user_id": uid,
                "full_name": item.user.full_name,
                "is_owner": item.user_id == group.owner_user_id,
                "items": [],
                "subtotal_paise": 0,
                "subtotal_rupees": 0.0,
            },
        )
        line_total = item.dish.price_paise * item.quantity
        bucket["items"].append(  # type: ignore[union-attr]
            {
                "item_id": str(item.id),
                "dish_id": item.dish_id,
                "name": item.dish.name,
                "quantity": item.quantity,
                "unit_price_paise": item.dish.price_paise,
                "line_total_paise": line_total,
                "line_total_rupees": paise_to_rupees_float(line_total),
            }
        )
        bucket["subtotal_paise"] = int(bucket["subtotal_paise"]) + line_total  # type: ignore[arg-type]
        bucket["subtotal_rupees"] = paise_to_rupees_float(int(bucket["subtotal_paise"]))  # type: ignore[arg-type]

    return {
        "group_id": str(group.id),
        "title": group.title,
        "owner_user_id": str(group.owner_user_id),
        "invite_token": group.invite_token,
        "status": group.status,
        "expires_at": _as_utc(group.expires_at).isoformat(),
        "confirmed_at": _as_utc(group.confirmed_at).isoformat() if group.confirmed_at else None,
        "restaurant": (
            {"id": restaurant.id, "name": restaurant.name, "city": restaurant.city}
            if restaurant
            else None
        ),
        "participants": list(by_user.values()),
        "subtotal_paise": subtotal_paise,
        "subtotal_rupees": paise_to_rupees_float(subtotal_paise),
        "pricing": pricing.to_dict() if pricing else None,
    }


def create_group_order(
    db: Session,
    owner: User,
    *,
    title: str,
    expires_in_minutes: int = 120,
) -> dict[str, object]:
    now = datetime.now(timezone.utc)
    ttl = max(5, min(expires_in_minutes, 1440))
    group = GroupOrder(
        owner_user_id=owner.id,
        title=title.strip()[:120] or "Group Order",
        invite_token=secrets.token_urlsafe(24),
        status="open",
        expires_at=now + timedelta(minutes=ttl),
        created_at=now,
    )
    db.add(group)
    db.flush()
    db.add(GroupOrderMember(group_id=group.id, user_id=owner.id, joined_at=now))
    db.commit()

    loaded = _load_group_for_member(db, str(group.id), owner.id)
    return _serialize_group(db, loaded)


def join_group_order(db: Session, user: User, invite_token: str) -> dict[str, object]:
    group = db.execute(
        select(GroupOrder)
        .options(selectinload(GroupOrder.members))
        .where(GroupOrder.invite_token == invite_token.strip())
    ).scalar_one_or_none()
    if group is None:
        raise AppError(
            code="INVALID_INVITE_TOKEN",
            message="Group invitation link is invalid.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    if group.status != "open":
        raise AppError(
            code="GROUP_CLOSED",
            message="This group order is no longer open for joining.",
            status_code=status.HTTP_409_CONFLICT,
        )
    now = datetime.now(timezone.utc)
    if now > _as_utc(group.expires_at):
        raise AppError(
            code="INVITE_EXPIRED",
            message="This group invitation link has expired.",
            status_code=status.HTTP_410_GONE,
        )

    if user.id not in {m.user_id for m in group.members}:
        db.add(GroupOrderMember(group_id=group.id, user_id=user.id, joined_at=now))
        db.commit()

    loaded = _load_group_for_member(db, str(group.id), user.id)
    return _serialize_group(db, loaded)


def get_group_order(db: Session, user: User, group_id: str) -> dict[str, object]:
    group = _load_group_for_member(db, group_id, user.id)
    return _serialize_group(db, group)


def add_group_item(
    db: Session,
    user: User,
    *,
    group_id: str,
    dish_id: str,
    quantity: int = 1,
) -> dict[str, object]:
    group = _load_group_for_member(db, group_id, user.id)
    if group.status != "open":
        raise AppError(
            code="GROUP_CLOSED",
            message="Cannot modify items after the group order is closed.",
            status_code=status.HTTP_409_CONFLICT,
        )
    if datetime.now(timezone.utc) > _as_utc(group.expires_at):
        raise AppError(
            code="INVITE_EXPIRED",
            message="This group order session has expired.",
            status_code=status.HTTP_410_GONE,
        )
    if not (1 <= quantity <= 20):
        raise AppError(
            code="VALIDATION_ERROR",
            message="Quantity must be between 1 and 20.",
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        )

    dish = db.execute(
        select(Dish).options(selectinload(Dish.restaurant)).where(Dish.id == dish_id.strip())
    ).scalar_one_or_none()
    if dish is None or dish.restaurant is None:
        raise AppError(
            code="DISH_NOT_FOUND",
            message="Dish not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    if group.restaurant_id is not None and group.restaurant_id != dish.restaurant_id:
        raise AppError(
            code="DIFFERENT_RESTAURANT",
            message="All items in a group order must come from the same restaurant.",
            status_code=status.HTTP_409_CONFLICT,
        )

    safety = evaluate_dish_safety(user.profile, dish, dish.restaurant)
    if not safety.is_safe:
        raise AppError(
            code=safety.primary_error_code or "SAFETY_VIOLATION",
            message=safety.primary_message or "This dish violates your dietary or allergen safety rules.",
            status_code=status.HTTP_400_BAD_REQUEST,
            details={"blocked_reasons": safety.blocked_reasons},
        )

    group.restaurant_id = dish.restaurant_id
    db.add(
        GroupOrderItem(
            group_id=group.id,
            user_id=user.id,
            dish_id=dish.id,
            quantity=quantity,
        )
    )
    db.commit()

    loaded = _load_group_for_member(db, group_id, user.id)
    return _serialize_group(db, loaded)


def remove_group_item(
    db: Session,
    user: User,
    *,
    group_id: str,
    item_id: str,
) -> dict[str, object]:
    group = _load_group_for_member(db, group_id, user.id)
    if group.status != "open":
        raise AppError(
            code="GROUP_CLOSED",
            message="Cannot remove items after the group order is closed.",
            status_code=status.HTTP_409_CONFLICT,
        )
    try:
        iid = uuid.UUID(item_id.strip())
    except ValueError as exc:
        raise AppError(
            code="ITEM_NOT_FOUND",
            message="Group cart item not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        ) from exc

    target = next((i for i in group.items if i.id == iid), None)
    if target is None:
        raise AppError(
            code="ITEM_NOT_FOUND",
            message="Group cart item not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    if target.user_id != user.id and group.owner_user_id != user.id:
        raise AppError(
            code="FORBIDDEN",
            message="You can only remove your own items from the group cart.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    db.delete(target)
    db.flush()
    remaining_items = [i for i in group.items if i.id != iid]
    if not remaining_items:
        group.restaurant_id = None
    db.commit()

    loaded = _load_group_for_member(db, group_id, user.id)
    return _serialize_group(db, loaded)


def confirm_group_order(db: Session, user: User, group_id: str) -> dict[str, object]:
    group = _load_group_for_member(db, group_id, user.id)
    if group.owner_user_id != user.id:
        raise AppError(
            code="ONLY_OWNER_CAN_CONFIRM",
            message="Only the group order owner can confirm and lock the final order.",
            status_code=status.HTTP_403_FORBIDDEN,
        )
    if group.status != "open":
        raise AppError(
            code="GROUP_CLOSED",
            message="This group order has already been confirmed or cancelled.",
            status_code=status.HTTP_409_CONFLICT,
        )
    if not group.items:
        raise AppError(
            code="EMPTY_CART",
            message="Cannot confirm an empty group order.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    group.status = "confirmed"
    group.confirmed_at = datetime.now(timezone.utc)
    db.commit()

    loaded = _load_group_for_member(db, group_id, user.id)
    return _serialize_group(db, loaded)
