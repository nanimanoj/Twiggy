"""Restaurant discovery and safety-annotated menu REST endpoints."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db.models import User
from app.db.session import get_db
from app.schemas.catalog import (
    MenuResponse,
    RestaurantDetailResponse,
    RestaurantSearchResponse,
)
from app.services import catalog_service

router = APIRouter(prefix="/api/restaurants", tags=["restaurants"])


@router.get("", response_model=RestaurantSearchResponse)
def list_restaurants(
    q: str | None = Query(default=None, max_length=120),
    city: str | None = Query(default=None, max_length=80),
    cuisine: str | None = Query(default=None, max_length=80),
    open_only: bool = Query(default=True),
    min_rating: float | None = Query(default=None, ge=0, le=5),
    max_price: float | None = Query(default=None, gt=0),
    max_eta_mins: int | None = Query(default=None, ge=1, le=180),
    user_lat: float | None = Query(default=None, ge=-90, le=90),
    user_lng: float | None = Query(default=None, ge=-180, le=180),
    limit: int = Query(default=10, ge=1, le=25),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return catalog_service.search_restaurants(
        db,
        current_user.profile,
        query=q,
        city=city,
        cuisine=cuisine,
        open_only=open_only,
        min_rating=min_rating,
        max_price_rupees=max_price,
        max_eta_mins=max_eta_mins,
        user_lat=user_lat,
        user_lng=user_lng,
        limit=limit,
        offset=offset,
    )


@router.get("/{restaurant_id}", response_model=RestaurantDetailResponse)
def get_restaurant(
    restaurant_id: str,
    user_lat: float | None = Query(default=None, ge=-90, le=90),
    user_lng: float | None = Query(default=None, ge=-180, le=180),
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return catalog_service.get_restaurant_detail(
        db,
        restaurant_id,
        user_lat=user_lat,
        user_lng=user_lng,
    )


@router.get("/{restaurant_id}/menu", response_model=MenuResponse)
def get_restaurant_menu(
    restaurant_id: str,
    q: str | None = Query(default=None, max_length=120),
    min_spice: int | None = Query(default=None, ge=0, le=5),
    max_spice: int | None = Query(default=None, ge=0, le=5),
    max_price: float | None = Query(default=None, gt=0),
    jain_only: bool = Query(default=False),
    include_unsafe: bool = Query(default=False),
    user_lat: float | None = Query(default=None, ge=-90, le=90),
    user_lng: float | None = Query(default=None, ge=-180, le=180),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return catalog_service.get_menu(
        db,
        current_user.profile,
        restaurant_id,
        query=q,
        min_spice=min_spice,
        max_spice=max_spice,
        max_price_rupees=max_price,
        jain_only=jain_only,
        include_unsafe=include_unsafe,
        user_lat=user_lat,
        user_lng=user_lng,
    )
