"""Security and safety audit event logging service."""

from typing import Any
import uuid

from sqlalchemy.orm import Session

from app.db.models import SecurityEvent

_REDACTED_KEYS = frozenset({"token", "confirmation_id", "password", "authorization", "jwt", "secret"})


def _redact_details(details: dict[str, Any] | None) -> dict[str, Any]:
    if not details:
        return {}
    clean: dict[str, Any] = {}
    for key, value in details.items():
        if key.lower() in _REDACTED_KEYS:
            clean[key] = "<REDACTED>"
        else:
            clean[key] = value
    return clean


def log_security_event(
    db: Session,
    *,
    event_type: str,
    user_id: uuid.UUID | None = None,
    severity: str = "warning",
    details: dict[str, Any] | None = None,
) -> SecurityEvent:
    """Append a redacted SecurityEvent row to the current session."""
    event = SecurityEvent(
        user_id=user_id,
        event_type=event_type,
        severity=severity,
        details=_redact_details(details),
    )
    db.add(event)
    return event
