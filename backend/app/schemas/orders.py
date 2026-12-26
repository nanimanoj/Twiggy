"""Pydantic schemas for order preview, placement, tracking, and cancellation."""

from pydantic import BaseModel, Field

from app.schemas.cart import BudgetOut, CartRestaurantSummary, PricingOut


class PreviewOrderRequest(BaseModel):
    delivery_address: str | None = Field(default=None, max_length=500)


class PlaceOrderRequest(BaseModel):
    confirmation_id: str = Field(min_length=1, max_length=256)
    confirm_high_value: bool = False
    delivery_address: str | None = Field(default=None, max_length=500)


class CancelOrderRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=300)


class OrderItemSnapshotOut(BaseModel):
    dish_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    allergens: list[str] | None
    quantity: int
    unit_price_paise: int
    unit_price_rupees: float
    line_total_paise: int
    line_total_rupees: float


class PreviewOrderResponse(BaseModel):
    confirmation_id: str
    expires_at: str
    expires_in_seconds: int
    restaurant: dict[str, object]
    delivery_city: str
    delivery_address: str | None
    items: list[OrderItemSnapshotOut]
    pricing: PricingOut
    budget: BudgetOut
    within_budget: bool
    requires_high_value_confirmation: bool
    message: str


class TimelineEntryOut(BaseModel):
    status: str
    timestamp: str


class OrderResponse(BaseModel):
    order_id: str
    order_number: str
    restaurant_id: str
    restaurant_name: str | None
    status: str
    stored_status: str
    can_cancel: bool
    estimated_delivery_mins: int
    subtotal_paise: int
    subtotal_rupees: float
    tax_paise: int
    tax_rupees: float
    delivery_fee_paise: int
    delivery_fee_rupees: float
    grand_total_paise: int
    grand_total_rupees: float
    high_value_confirmed: bool
    delivery_city: str
    delivery_address: str | None
    placed_at: str
    cancelled_at: str | None
    cancel_reason: str | None
    timeline: list[TimelineEntryOut]
    items: list[OrderItemSnapshotOut]
    refund_status: str | None = None


class OrderListResponse(BaseModel):
    orders: list[OrderResponse]
    limit: int
    offset: int


class TrackingRestaurantOut(BaseModel):
    id: str
    name: str
    city: str
    lat: float
    lng: float


class TrackingDestinationOut(BaseModel):
    city: str
    address: str | None
    lat: float
    lng: float
    is_city_center_approx: bool


class UpdateLiveLocationRequest(BaseModel):
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)
    accuracy_m: float | None = Field(default=None, ge=0.0, le=50000.0)
    heading: float | None = Field(default=None, ge=0.0, le=360.0)
    speed_kmh: float | None = Field(default=None, ge=0.0, le=250.0)
    partner_name: str | None = Field(default=None, max_length=120)
    vehicle: str | None = Field(default=None, max_length=120)


class TrackingPartnerOut(BaseModel):
    name: str
    vehicle: str
    lat: float
    lng: float
    progress_ratio: float
    is_simulated: bool
    accuracy_m: float | None = None
    heading: float | None = None
    speed_kmh: float | None = None
    updated_at: str | None = None


class OrderTrackingResponse(OrderResponse):
    tracking_mode: str
    disclaimer: str
    restaurant: TrackingRestaurantOut
    destination: TrackingDestinationOut
    partner: TrackingPartnerOut
    route_distance_km: float
    remaining_distance_km: float
    next_milestone: str | None = None
    next_milestone_in_seconds: int | None = None
