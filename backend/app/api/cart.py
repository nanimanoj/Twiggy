"""Per-user shopping cart REST endpoints."""

import uuid

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.exceptions import AppError
from app.db.models import User
from app.db.session import get_db
from app.schemas.cart import AddToCartRequest, CartResponse, UpdateCartItemRequest
from app.services import cart_service

router = APIRouter(prefix="/api/cart", tags=["cart"])


def _parse_item_id(raw_id: str) -> uuid.UUID:
    try:
        return uuid.UUID(raw_id)
    except ValueError as exc:
        raise AppError(
            code="CART_ITEM_NOT_FOUND",
            message="Cart item not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        ) from exc


@router.get("", response_model=CartResponse)
def view_cart(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return cart_service.build_cart_view(db, current_user)


@router.post("/items", response_model=CartResponse)
def add_cart_item(
    payload: AddToCartRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return cart_service.add_item_to_cart(
        db,
        current_user,
        dish_id=payload.dish_id.strip(),
        quantity=payload.quantity,
        replace_cart=payload.replace_cart,
    )


@router.patch("/items/{item_id}", response_model=CartResponse)
def update_cart_item(
    item_id: str,
    payload: UpdateCartItemRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return cart_service.update_cart_item_quantity(
        db,
        current_user,
        item_id=_parse_item_id(item_id),
        quantity=payload.quantity,
    )


@router.delete("/items/{item_id}", response_model=CartResponse)
def delete_cart_item(
    item_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return cart_service.remove_cart_item(
        db,
        current_user,
        item_id=_parse_item_id(item_id),
    )


@router.delete("", response_model=CartResponse)
def empty_cart(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return cart_service.clear_cart(db, current_user)
