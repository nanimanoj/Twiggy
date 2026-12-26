"""Pydantic schemas for Razorpay Standard Checkout payment endpoints."""

from pydantic import BaseModel, Field

from app.schemas.orders import OrderResponse


class CreatePaymentOrderRequest(BaseModel):
    confirmation_id: str = Field(min_length=1, max_length=256)
    confirm_high_value: bool = False
    delivery_address: str | None = Field(default=None, max_length=500)


class PaymentPrefillOut(BaseModel):
    name: str
    email: str


class CreatePaymentOrderResponse(BaseModel):
    payment_id: str
    razorpay_order_id: str
    razorpay_key_id: str
    amount_paise: int
    amount_rupees: float
    currency: str
    status: str
    high_value_confirmed: bool
    confirmation_id: str
    expires_at: str | None = None
    prefill: PaymentPrefillOut


class VerifyPaymentRequest(BaseModel):
    payment_id: str = Field(min_length=1, max_length=64)
    razorpay_order_id: str = Field(min_length=1, max_length=64)
    razorpay_payment_id: str = Field(min_length=1, max_length=64)
    razorpay_signature: str = Field(min_length=1, max_length=256)


class DemoCompletePaymentRequest(BaseModel):
    payment_id: str = Field(min_length=1, max_length=64)
    method: str = Field(default="upi", pattern="^(upi|card)$")


class VerifyPaymentResponse(BaseModel):
    payment_id: str
    status: str
    method: str | None = None
    order: OrderResponse
    idempotent_replay: bool = False


class UpdatePaymentStatusRequest(BaseModel):
    status: str = Field(pattern="^(failed|cancelled)$")
    reason: str | None = Field(default=None, max_length=300)


class PaymentStatusResponse(BaseModel):
    payment_id: str
    razorpay_order_id: str
    razorpay_payment_id: str | None = None
    order_id: str | None = None
    amount_paise: int
    amount_rupees: float
    currency: str
    method: str | None = None
    status: str
    failure_reason: str | None = None
    created_at: str
    verified_at: str | None = None


class PaymentHistoryResponse(BaseModel):
    payments: list[PaymentStatusResponse]
    limit: int
    offset: int
