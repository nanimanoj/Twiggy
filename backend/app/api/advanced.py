"""Advanced features REST endpoints: preference memory, smart recommendations, and group orders."""

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db.models import User
from app.db.session import get_db
from app.services import group_order_service, preferences_service

router = APIRouter(tags=["advanced"])


class CreateGroupRequest(BaseModel):
    title: str = Field(default="Group Order", min_length=1, max_length=120)
    expires_in_minutes: int = Field(default=120, ge=5, le=1440)


class AddGroupItemRequest(BaseModel):
    dish_id: str = Field(min_length=1, max_length=16)
    quantity: int = Field(default=1, ge=1, le=20)


@router.get("/api/preferences")
def get_preferences(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return preferences_service.get_user_preferences(db, current_user)


@router.get("/api/recommendations")
def get_recommendations(
    limit: int = Query(default=8, ge=1, le=20),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return preferences_service.get_smart_recommendations(db, current_user, limit=limit)


@router.post("/api/groups", status_code=status.HTTP_201_CREATED)
def create_group(
    payload: CreateGroupRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return group_order_service.create_group_order(
        db,
        current_user,
        title=payload.title,
        expires_in_minutes=payload.expires_in_minutes,
    )


@router.post("/api/groups/join/{invite_token}")
def join_group(
    invite_token: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return group_order_service.join_group_order(db, current_user, invite_token)


@router.get("/api/groups/{group_id}")
def get_group(
    group_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return group_order_service.get_group_order(db, current_user, group_id)


@router.post("/api/groups/{group_id}/items", status_code=status.HTTP_201_CREATED)
def add_item_to_group(
    group_id: str,
    payload: AddGroupItemRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return group_order_service.add_group_item(
        db,
        current_user,
        group_id=group_id,
        dish_id=payload.dish_id,
        quantity=payload.quantity,
    )


@router.delete("/api/groups/{group_id}/items/{item_id}")
def remove_item_from_group(
    group_id: str,
    item_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return group_order_service.remove_group_item(
        db,
        current_user,
        group_id=group_id,
        item_id=item_id,
    )


@router.post("/api/groups/{group_id}/confirm")
def confirm_group(
    group_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return group_order_service.confirm_group_order(db, current_user, group_id)
