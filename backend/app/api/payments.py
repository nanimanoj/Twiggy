"""Razorpay Standard Checkout REST API endpoints."""

import json

from fastapi import APIRouter, Depends, Header, Query, Request, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.exceptions import AppError
from app.db.models import User
from app.db.session import get_db
from app.schemas.payments import (
    CreatePaymentOrderRequest,
    CreatePaymentOrderResponse,
    DemoCompletePaymentRequest,
    PaymentHistoryResponse,
    PaymentStatusResponse,
    UpdatePaymentStatusRequest,
    VerifyPaymentRequest,
    VerifyPaymentResponse,
)
from app.services import payment_service

router = APIRouter(prefix="/api/payments", tags=["payments"])


@router.post("/create-order", response_model=CreatePaymentOrderResponse, status_code=status.HTTP_201_CREATED)
def create_payment_order_endpoint(
    payload: CreatePaymentOrderRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return payment_service.create_payment_order(
        db,
        current_user,
        confirmation_id=payload.confirmation_id,
        confirm_high_value=payload.confirm_high_value,
        delivery_address=payload.delivery_address,
    )


@router.post("/verify", response_model=VerifyPaymentResponse)
def verify_payment_endpoint(
    payload: VerifyPaymentRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return payment_service.verify_and_complete_payment(
        db,
        current_user,
        payment_id=payload.payment_id,
        razorpay_order_id=payload.razorpay_order_id,
        razorpay_payment_id=payload.razorpay_payment_id,
        razorpay_signature=payload.razorpay_signature,
    )


@router.post("/demo-complete", response_model=VerifyPaymentResponse)
def demo_complete_payment_endpoint(
    payload: DemoCompletePaymentRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return payment_service.demo_complete_payment(
        db,
        current_user,
        payment_id=payload.payment_id,
        method=payload.method,
    )


@router.post("/{payment_id}/status", response_model=PaymentStatusResponse)
def update_payment_status_endpoint(
    payment_id: str,
    payload: UpdatePaymentStatusRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return payment_service.record_client_payment_outcome(
        db,
        current_user,
        payment_id=payment_id,
        outcome_status=payload.status,
        reason=payload.reason,
    )


@router.get("", response_model=PaymentHistoryResponse)
def list_payments_endpoint(
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return payment_service.list_user_payments(db, current_user, limit=limit, offset=offset)


@router.post("/webhook")
async def razorpay_webhook_endpoint(
    request: Request,
    x_razorpay_signature: str = Header(default="", alias="X-Razorpay-Signature"),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    raw_body = await request.body()
    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception as exc:
        raise AppError(
            code="INVALID_WEBHOOK_PAYLOAD",
            message="Webhook body must be valid JSON.",
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc
    return payment_service.handle_razorpay_webhook(
        db,
        raw_body=raw_body,
        signature_header=x_razorpay_signature,
        payload=payload if isinstance(payload, dict) else {},
    )


@router.get("/{payment_id}", response_model=PaymentStatusResponse)
def get_payment_status_endpoint(
    payment_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return payment_service.get_payment_status(db, current_user, payment_id)
