"""Pydantic schemas for shopping cart operations."""

from pydantic import BaseModel, Field


class AddToCartRequest(BaseModel):
    dish_id: str = Field(min_length=1, max_length=16)
    quantity: int = Field(default=1, ge=1, le=20)
    replace_cart: bool = False


class UpdateCartItemRequest(BaseModel):
    quantity: int = Field(ge=0, le=20)


class CartRestaurantSummary(BaseModel):
    id: str
    name: str
    city: str
    is_open: bool
    estimated_delivery_mins: int | None = None


class CartItemOut(BaseModel):
    item_id: str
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
    is_safe_for_user: bool
    blocked_reasons: list[str]


class PricingOut(BaseModel):
    subtotal_paise: int
    subtotal_rupees: float
    tax_rate_percent: int
    tax_paise: int
    tax_rupees: float
    delivery_fee_paise: int
    delivery_fee_rupees: float
    grand_total_paise: int
    grand_total_rupees: float
    requires_high_value_confirmation: bool


class BudgetOut(BaseModel):
    limit_paise: int | None
    limit_rupees: float | None
    remaining_paise: int | None
    remaining_rupees: float | None
    overage_paise: int
    overage_rupees: float
    within_budget: bool
    requires_high_value_confirmation: bool


class CartResponse(BaseModel):
    cart_id: str
    version: int
    restaurant: CartRestaurantSummary | None
    items: list[CartItemOut]
    item_count: int
    pricing: PricingOut
    budget: BudgetOut
    is_safe: bool
    unsafe_items: list[dict[str, object]]
    requires_high_value_confirmation: bool
