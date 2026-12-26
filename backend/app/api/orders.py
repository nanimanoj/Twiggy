"""Order preview, placement, tracking, and cancellation REST endpoints."""

import asyncio
import json

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db.models import User
from app.db.session import get_db
from app.schemas.orders import (
    CancelOrderRequest,
    OrderListResponse,
    OrderResponse,
    OrderTrackingResponse,
    PlaceOrderRequest,
    PreviewOrderRequest,
    PreviewOrderResponse,
    UpdateLiveLocationRequest,
)
from app.services import order_service

router = APIRouter(prefix="/api/orders", tags=["orders"])


@router.post("/preview", response_model=PreviewOrderResponse)
def preview_order_endpoint(
    payload: PreviewOrderRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    address = payload.delivery_address if payload else None
    return order_service.preview_order(db, current_user, delivery_address=address)


@router.post("", response_model=OrderResponse, status_code=status.HTTP_201_CREATED)
def place_order_endpoint(
    payload: PlaceOrderRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return order_service.place_order(
        db,
        current_user,
        confirmation_id=payload.confirmation_id,
        confirm_high_value=payload.confirm_high_value,
        delivery_address=payload.delivery_address,
    )


@router.get("", response_model=OrderListResponse)
def list_orders_endpoint(
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return order_service.list_orders(db, current_user, limit=limit, offset=offset)


@router.get("/{order_id}/tracking/stream")
async def stream_order_tracking_endpoint(
    order_id: str,
    interval_seconds: float = Query(default=5.0, ge=0.1, le=30.0),
    max_events: int = Query(default=60, ge=1, le=120),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """Authenticated, user-isolated Server-Sent Events stream for simulated live order tracking."""
    # Validate ownership & existence before starting the SSE stream (returns 404 cleanly on mismatch)
    initial = order_service.get_order_tracking(db, current_user, order_id)

    async def event_generator():
        payload = initial
        for idx in range(max_events):
            data = json.dumps(payload, default=str)
            yield f"event: tracking\ndata: {data}\n\n"
            if payload.get("status") in {"DELIVERED", "CANCELLED"}:
                yield f"event: complete\ndata: {json.dumps({'status': payload.get('status')})}\n\n"
                return
            if idx + 1 >= max_events:
                return
            await asyncio.sleep(interval_seconds)
            db.expire_all()
            payload = order_service.get_order_tracking(db, current_user, order_id)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/{order_id}/tracking", response_model=OrderTrackingResponse)
def get_order_tracking_endpoint(
    order_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return order_service.get_order_tracking(db, current_user, order_id)


@router.post("/{order_id}/tracking/location", response_model=OrderTrackingResponse)
def update_order_live_location_endpoint(
    order_id: str,
    payload: UpdateLiveLocationRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return order_service.update_order_live_location(
        db,
        current_user,
        order_id,
        lat=payload.lat,
        lng=payload.lng,
        accuracy_m=payload.accuracy_m,
        heading=payload.heading,
        speed_kmh=payload.speed_kmh,
        partner_name=payload.partner_name,
        vehicle=payload.vehicle,
    )


@router.get("/{order_id}", response_model=OrderResponse)
def track_order_endpoint(
    order_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return order_service.track_order(db, current_user, order_id)


@router.post("/{order_id}/cancel", response_model=OrderResponse)
def cancel_order_endpoint(
    order_id: str,
    payload: CancelOrderRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    reason = payload.reason if payload else None
    return order_service.cancel_order(db, current_user, order_id, reason=reason)
