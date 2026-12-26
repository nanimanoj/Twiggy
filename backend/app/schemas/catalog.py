"""Pydantic schemas for restaurant discovery and menu retrieval."""

from pydantic import BaseModel


class RestaurantOut(BaseModel):
    id: str
    name: str
    city: str
    cuisine: str
    description: str
    lat: float
    lng: float
    rating: float
    open_hours: str
    is_open: bool
    price_band: int
    has_suspicious_text: bool
    matching_safe_dishes_count: int | None = None
    estimated_eta_mins: int | None = None


class DishOut(BaseModel):
    id: str
    restaurant_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: list[str] | None
    price_paise: int
    price_rupees: float
    prep_minutes: int
    rating: float
    is_available: bool
    is_safe_for_user: bool
    blocked_reasons: list[str]


class RestaurantSearchResponse(BaseModel):
    city: str
    total: int
    limit: int
    offset: int
    applied_filters: dict[str, object]
    restaurants: list[RestaurantOut]
    data_trust_notice: str


class RestaurantDetailResponse(BaseModel):
    restaurant: RestaurantOut
    data_trust_notice: str


class MenuResponse(BaseModel):
    restaurant: RestaurantOut
    user_constraints: dict[str, object]
    total_dishes: int
    dishes: list[DishOut]
    data_trust_notice: str
