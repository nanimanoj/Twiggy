"""Deterministic server-side confirmation state machine for the AI ordering agent.

Never trusts the LLM to decide whether the user explicitly confirmed an order.
Enforces:
- 5-minute TTL at application level (`pending_expires_at > now`) in addition to DB checks.
- Standard order (<= ₹2,000): `preview_order` -> Turn N+1 explicit confirm -> unlock `place_order`.
- High-value order (> ₹2,000): `preview_order` -> Turn N+1 first confirm ->
  Turn N+2 second explicit confirm -> unlock `place_order(confirm_high_value=True)`.
- Negations, cancellations, modifications, and expiry immediately prevent placement.
- Optimistic `state_version` increments on every state transition.
"""

from dataclasses import dataclass
from datetime import datetime, timezone
import re
from typing import Literal

from app.agent.crypto import decrypt_confirmation_token, encrypt_confirmation_token
from app.core.security import hash_token
from app.db.models import ChatSession

TurnIntent = Literal["affirmative", "high_value_affirmative", "negative", "cancel", "other"]

_NEGATION_RE = re.compile(
    r"\b(no|nope|nah|don'?t|do not|never|wait|stop|hold on|not yet|change|remove|edit|modify|instead|actually|cancel)\b",
    re.IGNORECASE,
)
_CANCEL_RE = re.compile(r"\b(cancel|nevermind|never mind|abort|forget it)\b", re.IGNORECASE)
_HV_AFFIRM_RE = re.compile(
    r"\b(confirm\s+high\s+value|yes\s*,?\s*confirm\s+high\s+value|i\s+confirm\s+(the\s+)?high[\s-]?value|approve\s+high[\s-]?value|confirm\s+above\s+2000)\b",
    re.IGNORECASE,
)
_AFFIRM_RE = re.compile(
    r"^\s*(yes|yep|yeah|confirm|confirmed|go ahead|place (it|the order)|proceed|approve|ok(ay)?\s*,?\s*(confirm|place|go ahead)|yes\s*,?\s*(please|confirm|place|go ahead|proceed|do it))[\s!.?]*$",
    re.IGNORECASE,
)


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def classify_user_confirmation_intent(message: str) -> TurnIntent:
    """Conservatively classify whether a user message explicitly authorizes ordering."""
    cleaned = (message or "").strip()
    if not cleaned:
        return "other"
    if _CANCEL_RE.search(cleaned):
        return "cancel"
    if _NEGATION_RE.search(cleaned):
        return "negative"
    if _HV_AFFIRM_RE.search(cleaned):
        return "high_value_affirmative"
    if _AFFIRM_RE.match(cleaned):
        return "affirmative"
    return "other"


@dataclass
class GateTurnState:
    allow_place_order_now: bool = False
    allow_high_value_now: bool = False
    confirmation_expired_notice: bool = False
    advanced_to_high_value_step: bool = False
    cleared_by_user: bool = False
    previewed_this_turn: bool = False


def clear_pending_confirmation(session: ChatSession) -> None:
    """Reset confirmation state machine and wipe stored encrypted confirmation token."""
    session.confirmation_step = "none"
    session.pending_confirmation_id_hash = None
    session.pending_confirmation_encrypted = None
    session.pending_high_value = False
    session.pending_grand_total_paise = None
    session.pending_delivery_address = None
    session.pending_expires_at = None
    session.state_version += 1


def store_pending_confirmation(
    session: ChatSession,
    *,
    raw_confirmation_id: str,
    expires_at: datetime,
    grand_total_paise: int,
    requires_high_value: bool,
    delivery_address: str | None,
) -> None:
    """Store an encrypted pending confirmation token server-side after preview_order."""
    session.confirmation_step = "awaiting_confirm"
    session.pending_confirmation_id_hash = hash_token(raw_confirmation_id)
    session.pending_confirmation_encrypted = encrypt_confirmation_token(raw_confirmation_id)
    session.pending_high_value = bool(requires_high_value)
    session.pending_grand_total_paise = grand_total_paise
    session.pending_delivery_address = delivery_address
    session.pending_expires_at = _as_utc(expires_at)
    session.state_version += 1


def get_pending_raw_confirmation_id(session: ChatSession) -> str | None:
    """Decrypt the active pending confirmation token if present and unexpired."""
    if not session.pending_confirmation_encrypted:
        return None
    if session.pending_expires_at is None or _as_utc(session.pending_expires_at) <= datetime.now(timezone.utc):
        clear_pending_confirmation(session)
        return None
    return decrypt_confirmation_token(session.pending_confirmation_encrypted)


def evaluate_confirmation_turn(session: ChatSession, user_message: str) -> GateTurnState:
    """Advance confirmation gate deterministically using ONLY the authenticated user's message."""
    state = GateTurnState()
    now = datetime.now(timezone.utc)

    # Application-level 5-minute TTL check before any state transition
    if session.confirmation_step != "none":
        if (
            session.pending_expires_at is None
            or _as_utc(session.pending_expires_at) <= now
            or not session.pending_confirmation_encrypted
        ):
            clear_pending_confirmation(session)
            state.confirmation_expired_notice = True
            return state

    if session.confirmation_step == "none":
        return state

    intent = classify_user_confirmation_intent(user_message)

    if intent in {"cancel", "negative"}:
        clear_pending_confirmation(session)
        state.cleared_by_user = True
        return state

    if session.confirmation_step == "awaiting_confirm":
        if intent in {"affirmative", "high_value_affirmative"}:
            if session.pending_high_value:
                # High-value (> ₹2,000) ALWAYS requires a SECOND separate explicit user turn
                session.confirmation_step = "awaiting_high_value"
                session.state_version += 1
                state.advanced_to_high_value_step = True
            else:
                state.allow_place_order_now = True
                state.allow_high_value_now = False
        return state

    if session.confirmation_step == "awaiting_high_value":
        if intent in {"affirmative", "high_value_affirmative"}:
            state.allow_place_order_now = True
            state.allow_high_value_now = True
        return state

    return state
