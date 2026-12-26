"""Per-user shopping cart service with strict safety, single-restaurant, and budget enforcement."""

import uuid

from fastapi import status
from sqlalchemy import select, update
from sqlalchemy.orm import Session, selectinload

from app.core.config import get_settings
from app.core.constants import paise_to_rupees_float
from app.core.exceptions import AppError
from app.db.models import Cart, CartItem, Dish, OrderConfirmation, Restaurant, User
from app.services.audit_service import log_security_event
from app.services.safety_service import (
    compute_eta_minutes,
    compute_pricing,
    evaluate_budget,
    evaluate_dish_safety,
)


def get_or_create_cart(db: Session, user_id: uuid.UUID) -> Cart:
    cart = db.execute(
        select(Cart)
        .options(selectinload(Cart.items).selectinload(CartItem.dish))
        .where(Cart.user_id == user_id)
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if cart is None:
        cart = Cart(user_id=user_id, version=1)
        db.add(cart)
        db.flush()
        db.refresh(cart)
    return cart


def invalidate_pending_confirmations(db: Session, user_id: uuid.UUID) -> None:
    """Invalidate every pending order confirmation owned by the user after any cart mutation."""
    db.execute(
        update(OrderConfirmation)
        .where(
            OrderConfirmation.user_id == user_id,
            OrderConfirmation.status == "pending",
        )
        .values(status="invalidated")
    )


def _enforce_budget_or_raise(
    db: Session,
    user: User,
    projected_subtotal_paise: int,
    *,
    action: str,
) -> None:
    pricing = compute_pricing(projected_subtotal_paise)
    budget_info = evaluate_budget(user.profile, pricing.grand_total_paise)
    if not budget_info["within_budget"]:
        log_security_event(
            db,
            event_type="BUDGET_BLOCK",
            user_id=user.id,
            severity="warning",
            details={
                "action": action,
                "grand_total_paise": pricing.grand_total_paise,
                "budget_paise": user.profile.budget_paise,
                "overage_paise": budget_info["overage_paise"],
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
            details={
                "pricing": pricing.to_dict(),
                "budget": budget_info,
            },
        )


def build_cart_view(db: Session, user: User) -> dict[str, object]:
    """Return full cart snapshot, live safety re-validation, integer-paise pricing, and budget status."""
    cart = get_or_create_cart(db, user.id)
    restaurant: Restaurant | None = (
        db.get(Restaurant, cart.restaurant_id) if cart.restaurant_id else None
    )

    items_out: list[dict[str, object]] = []
    subtotal_paise = 0
    prep_times: list[int] = []
    unsafe_items: list[dict[str, object]] = []

    for item in sorted(cart.items, key=lambda i: i.dish_id):
        dish = item.dish
        line_total = dish.price_paise * item.quantity
        subtotal_paise += line_total
        prep_times.append(dish.prep_minutes)

        safety_reasons: list[str] = []
        is_safe = True
        if restaurant is not None:
            safety = evaluate_dish_safety(user.profile, dish, restaurant)
            is_safe = safety.is_safe
            safety_reasons = safety.blocked_reasons
        if not is_safe:
            unsafe_items.append({"dish_id": dish.id, "name": dish.name, "reasons": safety_reasons})

        items_out.append(
            {
                "item_id": str(item.id),
                "dish_id": dish.id,
                "name": dish.name,
                "veg_type": dish.veg_type,
                "jain_friendly": dish.jain_friendly,
                "allergens": None if dish.allergens is None else list(dish.allergens),
                "quantity": item.quantity,
                "unit_price_paise": dish.price_paise,
                "unit_price_rupees": paise_to_rupees_float(dish.price_paise),
                "line_total_paise": line_total,
                "line_total_rupees": paise_to_rupees_float(line_total),
                "is_safe_for_user": is_safe,
                "blocked_reasons": safety_reasons,
            }
        )

    pricing = compute_pricing(subtotal_paise)
    budget = evaluate_budget(user.profile, pricing.grand_total_paise)
    eta = compute_eta_minutes(restaurant, prep_times) if restaurant and items_out else None

    return {
        "cart_id": str(cart.id),
        "version": cart.version,
        "restaurant": None
        if restaurant is None
        else {
            "id": restaurant.id,
            "name": restaurant.name,
            "city": restaurant.city,
            "is_open": restaurant.is_open,
            "estimated_delivery_mins": eta,
        },
        "items": items_out,
        "item_count": sum(i.quantity for i in cart.items),
        "pricing": pricing.to_dict(),
        "budget": budget,
        "is_safe": len(unsafe_items) == 0,
        "unsafe_items": unsafe_items,
        "requires_high_value_confirmation": pricing.requires_high_value_confirm,
    }


def add_item_to_cart(
    db: Session,
    user: User,
    *,
    dish_id: str,
    quantity: int = 1,
    replace_cart: bool = False,
) -> dict[str, object]:
    """Validate safety, single-restaurant constraint, quantity, and strict budget, then add dish."""
    settings = get_settings()
    if quantity < 1 or quantity > settings.max_cart_item_quantity:
        raise AppError(
            code="INVALID_QUANTITY",
            message=f"Quantity must be between 1 and {settings.max_cart_item_quantity}.",
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        )

    dish = db.get(Dish, dish_id)
    if dish is None:
        raise AppError(
            code="DISH_NOT_FOUND",
            message=f"Dish '{dish_id}' was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    restaurant = db.get(Restaurant, dish.restaurant_id)
    if restaurant is None:
        raise AppError(
            code="RESTAURANT_NOT_FOUND",
            message=f"Restaurant '{dish.restaurant_id}' was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    # Hard safety checks: open restaurant, availability, diet/Jain, fail-closed allergens
    safety = evaluate_dish_safety(user.profile, dish, restaurant)
    if not safety.is_safe:
        event_map = {
            "RESTAURANT_CLOSED": "CLOSED_RESTAURANT_BLOCK",
            "DIETARY_VIOLATION": "DIET_BLOCK",
            "ALLERGEN_VIOLATION": "ALLERGEN_BLOCK",
            "ALLERGEN_UNVERIFIED": "ALLERGEN_UNVERIFIED",
        }
        event_type = event_map.get(safety.primary_error_code or "", "SAFETY_BLOCK")
        log_security_event(
            db,
            event_type=event_type,
            user_id=user.id,
            severity="critical" if "ALLERGEN" in (safety.primary_error_code or "") else "warning",
            details={
                "dish_id": dish.id,
                "restaurant_id": restaurant.id,
                "reasons": safety.blocked_reasons,
                "blocked_allergens": safety.blocked_allergens,
            },
        )
        db.commit()
        raise AppError(
            code=safety.primary_error_code or "SAFETY_VIOLATION",
            message=safety.primary_message or "Dish violates user safety constraints.",
            status_code=status.HTTP_400_BAD_REQUEST,
            details={
                "dish_id": dish.id,
                "restaurant_id": restaurant.id,
                "blocked_reasons": safety.blocked_reasons,
                "blocked_allergens": safety.blocked_allergens,
            },
        )

    cart = get_or_create_cart(db, user.id)
    switching_restaurant = (
        cart.restaurant_id is not None
        and cart.items
        and cart.restaurant_id != restaurant.id
    )
    if switching_restaurant and not replace_cart:
        raise AppError(
            code="DIFFERENT_RESTAURANT",
            message=(
                f"Your cart already contains items from restaurant '{cart.restaurant_id}'. "
                "Pass replace_cart=true to replace it."
            ),
            status_code=status.HTTP_409_CONFLICT,
            details={
                "current_restaurant_id": cart.restaurant_id,
                "requested_restaurant_id": restaurant.id,
            },
        )

    # Calculate projected subtotal before mutating cart
    if switching_restaurant and replace_cart:
        projected_subtotal = dish.price_paise * quantity
        projected_qty = quantity
    else:
        existing_item = next((i for i in cart.items if i.dish_id == dish.id), None)
        current_subtotal = sum(i.dish.price_paise * i.quantity for i in cart.items)
        projected_subtotal = current_subtotal + (dish.price_paise * quantity)
        projected_qty = (existing_item.quantity if existing_item else 0) + quantity

    if projected_qty > settings.max_cart_item_quantity:
        raise AppError(
            code="INVALID_QUANTITY",
            message=f"Total quantity for '{dish.name}' cannot exceed {settings.max_cart_item_quantity}.",
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            details={"max_quantity": settings.max_cart_item_quantity, "requested_total": projected_qty},
        )

    if settings.strict_budget_in_add_to_cart:
        _enforce_budget_or_raise(db, user, projected_subtotal, action="add_to_cart")

    # Apply cart mutation safely
    if switching_restaurant and replace_cart:
        for old in list(cart.items):
            db.delete(old)
        db.flush()
        cart.items.clear()

    cart.restaurant_id = restaurant.id
    existing_item = next((i for i in cart.items if i.dish_id == dish.id), None)
    if existing_item is None:
        new_item = CartItem(cart_id=cart.id, dish_id=dish.id, quantity=quantity)
        db.add(new_item)
    else:
        existing_item.quantity = projected_qty

    cart.version += 1
    invalidate_pending_confirmations(db, user.id)
    db.commit()
    db.expire_all()
    return build_cart_view(db, user)


def update_cart_item_quantity(
    db: Session,
    user: User,
    *,
    item_id: uuid.UUID,
    quantity: int,
) -> dict[str, object]:
    """Update quantity of an owned cart item (0 removes item). Enforces safety & budget on increase."""
    settings = get_settings()
    if quantity < 0 or quantity > settings.max_cart_item_quantity:
        raise AppError(
            code="INVALID_QUANTITY",
            message=f"Quantity must be between 0 and {settings.max_cart_item_quantity}.",
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        )

    cart = get_or_create_cart(db, user.id)
    item = next((i for i in cart.items if i.id == item_id), None)
    if item is None:
        raise AppError(
            code="CART_ITEM_NOT_FOUND",
            message="Cart item not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    if quantity == 0:
        db.delete(item)
        db.flush()
        if len([i for i in cart.items if i.id != item_id]) == 0:
            cart.restaurant_id = None
        cart.version += 1
        invalidate_pending_confirmations(db, user.id)
        db.commit()
        db.expire_all()
        return build_cart_view(db, user)

    if quantity > item.quantity:
        restaurant = db.get(Restaurant, item.dish.restaurant_id)
        if restaurant is not None:
            safety = evaluate_dish_safety(user.profile, item.dish, restaurant)
            if not safety.is_safe:
                raise AppError(
                    code=safety.primary_error_code or "SAFETY_VIOLATION",
                    message=safety.primary_message or "Dish violates user safety constraints.",
                    status_code=status.HTTP_400_BAD_REQUEST,
                    details={"blocked_reasons": safety.blocked_reasons},
                )

    other_subtotal = sum(i.dish.price_paise * i.quantity for i in cart.items if i.id != item_id)
    projected_subtotal = other_subtotal + (item.dish.price_paise * quantity)
    if settings.strict_budget_in_add_to_cart and quantity > item.quantity:
        _enforce_budget_or_raise(db, user, projected_subtotal, action="update_cart_item")

    item.quantity = quantity
    cart.version += 1
    invalidate_pending_confirmations(db, user.id)
    db.commit()
    db.expire_all()
    return build_cart_view(db, user)


def remove_cart_item(db: Session, user: User, *, item_id: uuid.UUID) -> dict[str, object]:
    """Remove an owned item from the user's cart."""
    return update_cart_item_quantity(db, user, item_id=item_id, quantity=0)


def clear_cart(db: Session, user: User) -> dict[str, object]:
    """Empty the user's cart and invalidate pending order confirmations."""
    cart = get_or_create_cart(db, user.id)
    for item in list(cart.items):
        db.delete(item)
    cart.restaurant_id = None
    cart.version += 1
    invalidate_pending_confirmations(db, user.id)
    db.commit()
    db.expire_all()
    return build_cart_view(db, user)
