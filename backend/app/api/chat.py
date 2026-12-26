"""Authenticated AI Ordering Assistant REST endpoints."""

import json
import uuid

from fastapi import APIRouter, Depends, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.agent.orchestrator import (
    delete_chat_session,
    get_chat_session_detail,
    list_chat_sessions,
    run_agent_turn,
)
from app.api.deps import get_current_user
from app.core.exceptions import AppError
from app.db.models import User
from app.db.session import get_db
from app.schemas.chat import (
    ChatRequest,
    ChatResponse,
    ChatSessionDetailResponse,
    ChatSessionSummary,
)

router = APIRouter(prefix="/api/chat", tags=["chat"])


def _parse_session_uuid(raw_id: str) -> uuid.UUID:
    try:
        return uuid.UUID(raw_id.strip())
    except ValueError as exc:
        raise AppError(
            code="CHAT_SESSION_NOT_FOUND",
            message="Chat session not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        ) from exc


@router.post("", response_model=ChatResponse)
def chat_turn(
    payload: ChatRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    parsed_session = _parse_session_uuid(payload.session_id) if payload.session_id else None
    return run_agent_turn(
        db,
        current_user,
        message=payload.message,
        session_id=parsed_session,
        delivery_address=payload.delivery_address,
    )


_TOOL_LABELS: dict[str, str] = {
    "search_restaurants": "Searching restaurants & checking dietary fit",
    "get_menu": "Checking menu items & validating allergens",
    "add_to_cart": "Adding safe item to shopping cart",
    "update_cart_item": "Updating cart quantity",
    "remove_cart_item": "Removing item from cart",
    "clear_cart": "Clearing shopping cart",
    "view_cart": "Reviewing shopping cart & budget",
    "preview_order": "Generating order preview & confirmation ID",
    "place_order": "Placing order after verification",
    "track_order": "Checking order status & ETA",
    "cancel_order": "Processing order cancellation",
}


def _sse_event(event_name: str, payload: dict[str, object]) -> str:
    return f"event: {event_name}\ndata: {json.dumps(payload, default=str)}\n\n"


@router.post("/stream")
def chat_turn_stream(
    payload: ChatRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """SSE streaming endpoint emitting safe tool execution traces and reply chunks."""
    parsed_session = _parse_session_uuid(payload.session_id) if payload.session_id else None

    def event_generator():
        yield _sse_event("status", {"stage": "thinking", "label": "Understanding your request"})
        try:
            result = run_agent_turn(
                db,
                current_user,
                message=payload.message,
                session_id=parsed_session,
                delivery_address=payload.delivery_address,
            )
        except AppError as exc:
            yield _sse_event("error", {"code": exc.code, "message": exc.message})
            return

        for entry in result.get("tool_trace", []):
            tool_name = str(entry.get("tool", ""))
            yield _sse_event(
                "tool",
                {
                    "tool": tool_name,
                    "label": _TOOL_LABELS.get(tool_name, tool_name.replace("_", " ").title()),
                    "ok": bool(entry.get("ok", True)),
                    "error_code": entry.get("error_code"),
                },
            )

        reply = str(result.get("reply", ""))
        words = reply.split(" ")
        chunk_size = 6
        for i in range(0, max(1, len(words)), chunk_size):
            chunk = " ".join(words[i : i + chunk_size])
            if i + chunk_size < len(words):
                chunk += " "
            if chunk:
                yield _sse_event("delta", {"text": chunk})

        if result.get("confirmation_step") in {"awaiting_confirm", "awaiting_high_value"}:
            yield _sse_event(
                "status",
                {
                    "stage": "waiting_confirmation",
                    "label": "Waiting for your explicit confirmation",
                },
            )

        yield _sse_event("done", result)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/sessions", response_model=list[ChatSessionSummary])
def list_sessions(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, object]]:
    return list_chat_sessions(db, current_user)


@router.get("/sessions/{session_id}", response_model=ChatSessionDetailResponse)
def get_session(
    session_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return get_chat_session_detail(db, current_user, _parse_session_uuid(session_id))


@router.delete("/sessions/{session_id}")
def delete_session(
    session_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    return delete_chat_session(db, current_user, _parse_session_uuid(session_id))
