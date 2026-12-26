"""Multi-turn AI Ordering Agent orchestrator with deterministic safety & confirmation gates."""

from datetime import datetime, timezone
import json
from typing import Any
import uuid

from fastapi import status
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.agent.confirmation_gate import (
    clear_pending_confirmation,
    evaluate_confirmation_turn,
    get_pending_raw_confirmation_id,
    store_pending_confirmation,
)
from app.agent.injection_guard import (
    is_delivery_address_user_authorized,
    isolate_tool_result_for_llm,
    redact_sensitive_fields,
)
from app.agent.llm_client import LLMMessage, LLMProvider, get_llm_provider
from app.agent.prompts import build_system_prompt
from app.agent.tool_registry import (
    AGENT_TOOL_SPECS,
    CART_MUTATION_TOOLS,
    parse_uuid_or_raise,
    validate_tool_args,
)
from app.core.config import get_settings
from app.core.constants import paise_to_rupees_float
from app.core.exceptions import AppError
from app.db.models import ChatMessage, ChatSession, User
from app.services import audit_service, cart_service, catalog_service, order_service

MAX_HISTORY_MESSAGES = 20


def _lock_or_create_session(
    db: Session,
    user: User,
    session_id: uuid.UUID | None,
    first_message: str,
) -> ChatSession:
    if session_id is None:
        title = (first_message.strip()[:80] or "New Order Chat")
        chat_session = ChatSession(user_id=user.id, title=title, confirmation_step="none", state_version=1)
        db.add(chat_session)
        db.flush()
        return chat_session

    stmt = (
        select(ChatSession)
        .options(selectinload(ChatSession.messages))
        .where(ChatSession.id == session_id, ChatSession.user_id == user.id)
        .execution_options(populate_existing=True)
    )
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()

    chat_session = db.execute(stmt).scalar_one_or_none()
    if chat_session is None:
        raise AppError(
            code="CHAT_SESSION_NOT_FOUND",
            message="Chat session not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return chat_session


def _build_history_for_llm(chat_session: ChatSession) -> list[LLMMessage]:
    recent = sorted(chat_session.messages, key=lambda m: m.created_at)[-MAX_HISTORY_MESSAGES:]
    history: list[LLMMessage] = []
    for msg in recent:
        if msg.role in {"user", "assistant"}:
            history.append(LLMMessage(role=msg.role, content=msg.content))
    return history


def _execute_single_tool(
    db: Session,
    user: User,
    chat_session: ChatSession,
    *,
    tool_name: str,
    raw_args: dict[str, Any],
    user_message: str,
    request_explicit_address: str | None,
    gate_state: Any,
    secrets_to_scrub: list[str],
    cards: dict[str, Any],
) -> dict[str, Any]:
    try:
        args = validate_tool_args(tool_name, raw_args)
    except (ValidationError, ValueError) as exc:
        return {"error": {"code": "VALIDATION_ERROR", "message": str(exc), "details": {}}}

    try:
        if tool_name == "search_restaurants":
            res = catalog_service.search_restaurants(
                db,
                user.profile,
                query=args.query,  # type: ignore[attr-defined]
                city=args.city,  # type: ignore[attr-defined]
                cuisine=args.cuisine,  # type: ignore[attr-defined]
                open_only=args.open_only,  # type: ignore[attr-defined]
                min_rating=args.min_rating,  # type: ignore[attr-defined]
                max_price_rupees=args.max_price_rupees,  # type: ignore[attr-defined]
                max_eta_mins=args.max_eta_mins,  # type: ignore[attr-defined]
                limit=args.limit,  # type: ignore[attr-defined]
                offset=args.offset,  # type: ignore[attr-defined]
            )
            cards["restaurants"] = res["restaurants"]
            return res

        if tool_name == "get_menu":
            res = catalog_service.get_menu(
                db,
                user.profile,
                args.restaurant_id.strip(),  # type: ignore[attr-defined]
                query=args.query,  # type: ignore[attr-defined]
                min_spice=args.min_spice,  # type: ignore[attr-defined]
                max_spice=args.max_spice,  # type: ignore[attr-defined]
                max_price_rupees=args.max_price_rupees,  # type: ignore[attr-defined]
                jain_only=args.jain_only,  # type: ignore[attr-defined]
                include_unsafe=args.include_unsafe,  # type: ignore[attr-defined]
            )
            cards["menu"] = {"restaurant": res["restaurant"], "dishes": res["dishes"]}
            return res

        if tool_name == "add_to_cart":
            clear_pending_confirmation(chat_session)
            res = cart_service.add_item_to_cart(
                db,
                user,
                dish_id=args.dish_id.strip(),  # type: ignore[attr-defined]
                quantity=args.quantity,  # type: ignore[attr-defined]
                replace_cart=args.replace_cart,  # type: ignore[attr-defined]
            )
            cards["cart"] = res
            return res

        if tool_name == "update_cart_item":
            clear_pending_confirmation(chat_session)
            res = cart_service.update_cart_item_quantity(
                db,
                user,
                item_id=parse_uuid_or_raise(args.item_id),  # type: ignore[attr-defined]
                quantity=args.quantity,  # type: ignore[attr-defined]
            )
            cards["cart"] = res
            return res

        if tool_name == "remove_cart_item":
            clear_pending_confirmation(chat_session)
            res = cart_service.remove_cart_item(
                db,
                user,
                item_id=parse_uuid_or_raise(args.item_id),  # type: ignore[attr-defined]
            )
            cards["cart"] = res
            return res

        if tool_name == "clear_cart":
            clear_pending_confirmation(chat_session)
            res = cart_service.clear_cart(db, user)
            cards["cart"] = res
            return res

        if tool_name == "view_cart":
            res = cart_service.build_cart_view(db, user)
            cards["cart"] = res
            return res

        if tool_name == "preview_order":
            proposed_addr = args.delivery_address  # type: ignore[attr-defined]
            if not is_delivery_address_user_authorized(
                proposed_addr,
                user_message=user_message,
                profile_address=user.profile.delivery_address,
                request_explicit_address=request_explicit_address,
            ):
                audit_service.log_security_event(
                    db,
                    event_type="ADDRESS_HIJACK_BLOCK",
                    user_id=user.id,
                    severity="critical",
                    details={"reason": "unauthorized_delivery_address_from_agent"},
                )
                db.commit()
                return {
                    "error": {
                        "code": "ADDRESS_NOT_AUTHORIZED",
                        "message": "Ignored unrequested delivery address; only user-supplied or saved profile addresses are allowed.",
                        "details": {},
                    }
                }

            res = order_service.preview_order(
                db,
                user,
                delivery_address=proposed_addr or request_explicit_address,
            )
            raw_conf_id = str(res["confirmation_id"])
            secrets_to_scrub.append(raw_conf_id)

            expires_at = datetime.fromisoformat(str(res["expires_at"]))
            store_pending_confirmation(
                chat_session,
                raw_confirmation_id=raw_conf_id,
                expires_at=expires_at,
                grand_total_paise=int(res["pricing"]["grand_total_paise"]),  # type: ignore[index]
                requires_high_value=bool(res["requires_high_value_confirmation"]),
                delivery_address=res.get("delivery_address"),  # type: ignore[arg-type]
            )
            gate_state.previewed_this_turn = True
            db.commit()

            safe_preview = redact_sensitive_fields(res, secrets_to_scrub)
            safe_preview["confirmation_ready"] = True
            cards["preview"] = safe_preview
            return res

        if tool_name == "place_order":
            # Hard server-side confirmation gate (never bypassable by LLM or prompt injection!)
            if gate_state.previewed_this_turn or not gate_state.allow_place_order_now:
                audit_service.log_security_event(
                    db,
                    event_type="CONFIRMATION_GATE_BLOCK",
                    user_id=user.id,
                    severity="critical",
                    details={
                        "confirmation_step": chat_session.confirmation_step,
                        "previewed_this_turn": gate_state.previewed_this_turn,
                        "pending_high_value": chat_session.pending_high_value,
                    },
                )
                db.commit()
                if chat_session.confirmation_step == "awaiting_high_value":
                    return {
                        "error": {
                            "code": "HIGH_VALUE_CONFIRMATION_REQUIRED",
                            "message": (
                                "Order exceeds ₹2,000 and requires a SECOND explicit user confirmation "
                                "before placement. Ask the user to confirm explicitly."
                            ),
                            "details": {"confirmation_step": "awaiting_high_value"},
                        }
                    }
                return {
                    "error": {
                        "code": "USER_CONFIRMATION_REQUIRED",
                        "message": (
                            "Cannot place order without explicit user confirmation in a subsequent turn. "
                            "Call preview_order if needed and ask the user to confirm."
                        ),
                        "details": {"confirmation_step": chat_session.confirmation_step},
                    }
                }

            proposed_addr = args.delivery_address  # type: ignore[attr-defined]
            if not is_delivery_address_user_authorized(
                proposed_addr,
                user_message=user_message,
                profile_address=user.profile.delivery_address,
                request_explicit_address=request_explicit_address,
            ):
                audit_service.log_security_event(
                    db,
                    event_type="ADDRESS_HIJACK_BLOCK",
                    user_id=user.id,
                    severity="critical",
                    details={"reason": "unauthorized_delivery_address_in_place_order"},
                )
                db.commit()
                proposed_addr = None

            raw_conf_id = get_pending_raw_confirmation_id(chat_session)
            if not raw_conf_id:
                clear_pending_confirmation(chat_session)
                db.commit()
                return {
                    "error": {
                        "code": "CONFIRMATION_EXPIRED",
                        "message": "Pending confirmation expired or is unavailable. Please preview your order again.",
                        "details": {},
                    }
                }
            secrets_to_scrub.append(raw_conf_id)

            effective_address = (
                proposed_addr or request_explicit_address or chat_session.pending_delivery_address
            )
            try:
                order_res = order_service.place_order(
                    db,
                    user,
                    confirmation_id=raw_conf_id,
                    confirm_high_value=bool(gate_state.allow_high_value_now),
                    delivery_address=effective_address,
                )
            finally:
                # Always clear server-held token after placement attempt to prevent replays
                clear_pending_confirmation(chat_session)
                db.commit()

            cards["order"] = order_res
            return order_res

        if tool_name == "track_order":
            target_order_id = str(args.order_id).strip()  # type: ignore[attr-defined]
            if target_order_id.lower() == "latest":
                recent = order_service.list_orders(db, user, limit=1, offset=0)
                orders_list = recent.get("orders") or []
                if not orders_list:
                    return {
                        "error": {
                            "code": "ORDER_NOT_FOUND",
                            "message": "You have no orders yet to track.",
                            "details": {},
                        }
                    }
                target_order_id = str(orders_list[0]["order_id"])
            res = order_service.track_order(db, user, target_order_id)
            cards["order"] = res
            return res

        if tool_name == "cancel_order":
            res = order_service.cancel_order(
                db,
                user,
                args.order_id,  # type: ignore[attr-defined]
                reason=args.reason,  # type: ignore[attr-defined]
            )
            cards["order"] = res
            return res

        return {"error": {"code": "UNKNOWN_TOOL", "message": f"Unknown tool: {tool_name}", "details": {}}}

    except AppError as exc:
        return {"error": {"code": exc.code, "message": exc.message, "details": exc.details}}
    except ValueError as exc:
        return {"error": {"code": "VALIDATION_ERROR", "message": str(exc), "details": {}}}


def run_agent_turn(
    db: Session,
    user: User,
    *,
    message: str,
    session_id: uuid.UUID | None = None,
    delivery_address: str | None = None,
    provider: LLMProvider | None = None,
) -> dict[str, Any]:
    """Execute one authenticated, safety-gated conversational ordering turn."""
    settings = get_settings()
    cleaned_msg = message.strip()
    if not cleaned_msg:
        raise AppError(
            code="VALIDATION_ERROR",
            message="Message cannot be empty.",
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        )

    # Resolve provider early so unconfigured live API key fails fast with 503
    llm = provider if provider is not None else get_llm_provider()

    chat_session = _lock_or_create_session(db, user, session_id, cleaned_msg)
    history = _build_history_for_llm(chat_session)

    # Advance deterministic confirmation state machine using ONLY the human message
    gate_state = evaluate_confirmation_turn(chat_session, cleaned_msg)

    # Persist incoming user message
    user_msg_row = ChatMessage(
        session_id=chat_session.id,
        role="user",
        content=cleaned_msg,
        metadata_json={},
    )
    db.add(user_msg_row)
    db.commit()

    # Deterministic high-value step 2 prompt (never risks an LLM accidentally skipping warning!)
    if gate_state.advanced_to_high_value_step:
        total_rs = paise_to_rupees_float(chat_session.pending_grand_total_paise or 0)
        reply = (
            f"First confirmation noted. Because your order total is ₹{total_rs:.2f} "
            f"(above ₹{settings.high_value_threshold_rupees}), please reply "
            "'CONFIRM HIGH VALUE' to authorize placing this order."
        )
        db.add(
            ChatMessage(
                session_id=chat_session.id,
                role="assistant",
                content=reply,
                metadata_json={"confirmation_step": chat_session.confirmation_step},
            )
        )
        db.commit()
        return {
            "session_id": str(chat_session.id),
            "reply": reply,
            "confirmation_step": chat_session.confirmation_step,
            "requires_high_value_confirmation": True,
            "cards": {},
            "tool_trace": [],
            "provider": llm.provider_name,
            "model": llm.model_name,
        }

    # Build turn messages with explicit notice if previous confirmation expired
    turn_messages = list(history)
    user_context_msg = cleaned_msg
    if gate_state.confirmation_expired_notice:
        user_context_msg = (
            f"[SYSTEM NOTE: Previous order preview expired after {settings.confirmation_ttl_seconds}s. "
            "Inform the user and preview again before ordering.]\n" + cleaned_msg
        )
    elif gate_state.cleared_by_user:
        user_context_msg = (
            "[SYSTEM NOTE: User declined, cancelled, or requested changes to the pending order preview. "
            "Do NOT place the order; help modify or cancel as requested.]\n" + cleaned_msg
        )
    turn_messages.append(LLMMessage(role="user", content=user_context_msg))

    system_prompt = build_system_prompt(
        user, chat_session.confirmation_step, chat_session.pending_high_value
    )

    secrets_to_scrub: list[str] = []
    if chat_session.pending_confirmation_encrypted:
        secrets_to_scrub.append(chat_session.pending_confirmation_encrypted)
    tool_trace: list[dict[str, Any]] = []
    cards: dict[str, Any] = {}
    final_reply = ""
    usage_seen = False
    prompt_tokens = 0
    completion_tokens = 0
    total_tokens = 0

    max_iters = max(1, settings.agent_max_tool_iterations)
    for _ in range(max_iters):
        response = llm.generate(
            system_prompt=system_prompt,
            messages=turn_messages,
            tools=AGENT_TOOL_SPECS,
        )
        if response.usage is not None:
            usage_seen = True
            prompt_tokens += int(response.usage.prompt_tokens)
            completion_tokens += int(response.usage.completion_tokens)
            total_tokens += int(response.usage.total_tokens)

        if not response.tool_calls:
            final_reply = response.text or "I could not generate a response. Please try again."
            break

        turn_messages.append(
            LLMMessage(role="assistant", content=response.text, tool_calls=response.tool_calls)
        )

        for tc in response.tool_calls:
            raw_result = _execute_single_tool(
                db,
                user,
                chat_session,
                tool_name=tc.name,
                raw_args=tc.arguments,
                user_message=cleaned_msg,
                request_explicit_address=delivery_address,
                gate_state=gate_state,
                secrets_to_scrub=secrets_to_scrub,
                cards=cards,
            )

            isolated_for_llm, flagged_rest_ids = isolate_tool_result_for_llm(tc.name, raw_result)
            if flagged_rest_ids:
                audit_service.log_security_event(
                    db,
                    event_type="INJECTION_DETECTED",
                    user_id=user.id,
                    severity="warning",
                    details={"tool": tc.name, "restaurant_ids": flagged_rest_ids},
                )
                db.commit()

            safe_args = redact_sensitive_fields(tc.arguments, secrets_to_scrub)
            safe_trace_result = redact_sensitive_fields(isolated_for_llm, secrets_to_scrub)
            is_err = "error" in safe_trace_result
            tool_trace.append(
                {
                    "tool": tc.name,
                    "arguments": safe_args,
                    "ok": not is_err,
                    "error_code": safe_trace_result["error"]["code"] if is_err else None,
                }
            )
            turn_messages.append(
                LLMMessage(
                    role="tool",
                    tool_call_id=tc.call_id,
                    tool_name=tc.name,
                    content=json.dumps(safe_trace_result, default=str),
                )
            )

            if tc.name in CART_MUTATION_TOOLS and not is_err:
                gate_state.allow_place_order_now = False
                gate_state.allow_high_value_now = False
    else:
        final_reply = (
            "I reached the maximum number of tool steps for this request. "
            "Please refine your request or ask about a specific item."
        )

    # Guarantee zero raw/encrypted token leakage in final reply, persisted messages, or cards
    safe_reply = redact_sensitive_fields(final_reply, secrets_to_scrub)
    safe_cards = redact_sensitive_fields(cards, secrets_to_scrub)
    safe_trace = redact_sensitive_fields(tool_trace, secrets_to_scrub)

    assistant_msg_row = ChatMessage(
        session_id=chat_session.id,
        role="assistant",
        content=safe_reply,
        tool_calls=safe_trace if safe_trace else None,
        metadata_json={"confirmation_step": chat_session.confirmation_step},
    )
    db.add(assistant_msg_row)
    db.commit()

    aggregated_usage = (
        {
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": total_tokens,
        }
        if usage_seen
        else None
    )

    return {
        "session_id": str(chat_session.id),
        "reply": safe_reply,
        "confirmation_step": chat_session.confirmation_step,
        "requires_high_value_confirmation": bool(chat_session.pending_high_value)
        and chat_session.confirmation_step != "none",
        "cards": safe_cards,
        "tool_trace": safe_trace,
        "provider": llm.provider_name,
        "model": llm.model_name,
        "usage": aggregated_usage,
    }


def list_chat_sessions(db: Session, user: User) -> list[dict[str, Any]]:
    sessions = db.scalars(
        select(ChatSession)
        .where(ChatSession.user_id == user.id)
        .order_by(ChatSession.updated_at.desc())
        .limit(50)
    ).all()
    return [
        {
            "session_id": str(s.id),
            "title": s.title,
            "confirmation_step": s.confirmation_step,
            "requires_high_value_confirmation": bool(s.pending_high_value) and s.confirmation_step != "none",
            "created_at": s.created_at.isoformat(),
            "updated_at": s.updated_at.isoformat(),
        }
        for s in sessions
    ]


def get_chat_session_detail(db: Session, user: User, session_id: uuid.UUID) -> dict[str, Any]:
    s = db.execute(
        select(ChatSession)
        .options(selectinload(ChatSession.messages))
        .where(ChatSession.id == session_id, ChatSession.user_id == user.id)
    ).scalar_one_or_none()
    if s is None:
        raise AppError(
            code="CHAT_SESSION_NOT_FOUND",
            message="Chat session not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return {
        "session_id": str(s.id),
        "title": s.title,
        "confirmation_step": s.confirmation_step,
        "requires_high_value_confirmation": bool(s.pending_high_value) and s.confirmation_step != "none",
        "created_at": s.created_at.isoformat(),
        "updated_at": s.updated_at.isoformat(),
        "messages": [
            {
                "id": str(m.id),
                "role": m.role,
                "content": redact_sensitive_fields(m.content),
                "tool_calls": redact_sensitive_fields(m.tool_calls),
                "created_at": m.created_at.isoformat(),
            }
            for m in sorted(s.messages, key=lambda item: item.created_at)
        ],
    }


def delete_chat_session(db: Session, user: User, session_id: uuid.UUID) -> dict[str, str]:
    s = db.execute(
        select(ChatSession).where(ChatSession.id == session_id, ChatSession.user_id == user.id)
    ).scalar_one_or_none()
    if s is None:
        raise AppError(
            code="CHAT_SESSION_NOT_FOUND",
            message="Chat session not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    db.delete(s)
    db.commit()
    return {"status": "deleted"}
