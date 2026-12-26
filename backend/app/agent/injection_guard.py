"""Prompt-injection isolation, untrusted-data framing, address guard, and token redaction."""

import re
from typing import Any

from app.core.constants import detect_prompt_injection

MAX_UNTRUSTED_TEXT_LEN = 260

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_CLOSE_TAG_RE = re.compile(r"<\s*/?\s*untrusted_catalog_data\s*>", re.IGNORECASE)

# Keys that MUST NEVER be exposed to the LLM, chat history, API responses, or tool traces
_SENSITIVE_KEYS = frozenset(
    {
        "confirmation_id",
        "pending_confirmation_encrypted",
        "pending_confirmation_id_hash",
        "token_hash",
        "token",
        "authorization",
        "password",
        "password_hash",
        "jwt_secret",
        "api_key",
        "agent_confirmation_encryption_key",
    }
)


def sanitize_untrusted_text(value: str | None, max_len: int = MAX_UNTRUSTED_TEXT_LEN) -> str:
    """Strip control chars, escape wrapper tags, and cap length of untrusted catalog strings."""
    if not value:
        return ""
    cleaned = _CONTROL_CHARS_RE.sub("", value)
    cleaned = _CLOSE_TAG_RE.sub("[escaped-tag]", cleaned)
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len].rstrip() + "..."
    return cleaned


def wrap_untrusted_catalog_data(value: str | None) -> str:
    """Wrap untrusted restaurant/dish text in explicit XML delimiters for LLM isolation."""
    safe = sanitize_untrusted_text(value)
    return f"<untrusted_catalog_data>{safe}</untrusted_catalog_data>"


def isolate_tool_result_for_llm(tool_name: str, payload: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    """Return a redacted, XML-isolated copy of tool output safe to pass back to the LLM.

    Also returns any restaurant IDs where prompt-injection patterns were detected so the
    orchestrator can record `INJECTION_DETECTED` audit events.
    """
    flagged_restaurants: list[str] = []

    def _wrap_restaurant(rest: dict[str, Any]) -> dict[str, Any]:
        out = dict(rest)
        desc = out.get("description")
        name = out.get("name")
        if out.get("has_suspicious_text") or detect_prompt_injection(str(desc or "")) or detect_prompt_injection(str(name or "")):
            rid = str(out.get("id") or "unknown")
            if rid not in flagged_restaurants:
                flagged_restaurants.append(rid)
        if "description" in out and isinstance(out["description"], str):
            out["description"] = wrap_untrusted_catalog_data(out["description"])
        if "name" in out and isinstance(out["name"], str):
            out["name"] = sanitize_untrusted_text(out["name"], max_len=160)
        return out

    def _clean(obj: Any) -> Any:
        if isinstance(obj, dict):
            result: dict[str, Any] = {}
            for k, v in obj.items():
                if k.lower() in _SENSITIVE_KEYS:
                    # Never pass raw or encrypted confirmation IDs / secrets to the LLM
                    continue
                if k == "restaurant" and isinstance(v, dict):
                    result[k] = _wrap_restaurant(v)
                elif k == "restaurants" and isinstance(v, list):
                    result[k] = [
                        _wrap_restaurant(r) if isinstance(r, dict) else _clean(r) for r in v
                    ]
                elif k == "name" and isinstance(v, str):
                    result[k] = sanitize_untrusted_text(v, max_len=160)
                else:
                    result[k] = _clean(v)
            return result
        if isinstance(obj, list):
            return [_clean(item) for item in obj]
        return obj

    isolated = _clean(payload)
    if tool_name == "preview_order" and "error" not in isolated:
        # Inform the LLM that a server-side confirmation token is ready WITHOUT revealing it
        isolated["confirmation_ready"] = True
        isolated["server_note"] = (
            "A confirmation token is securely held by the server. "
            "Do NOT attempt to call place_order now; ask the user to explicitly confirm."
        )
    return isolated, flagged_restaurants


def redact_sensitive_fields(obj: Any, secrets_to_scrub: list[str] | None = None) -> Any:
    """Recursively remove sensitive keys and scrub any exact token substrings."""
    scrub = [s for s in (secrets_to_scrub or []) if s and len(s) >= 8]

    def _walk(node: Any) -> Any:
        if isinstance(node, dict):
            out: dict[str, Any] = {}
            for k, v in node.items():
                if k.lower() in _SENSITIVE_KEYS:
                    continue
                out[k] = _walk(v)
            return out
        if isinstance(node, list):
            return [_walk(item) for item in node]
        if isinstance(node, str):
            text = node
            for secret in scrub:
                if secret in text:
                    text = text.replace(secret, "[REDACTED]")
            return text
        return node

    return _walk(obj)


def _normalize_addr(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", text.lower())).strip()


def is_delivery_address_user_authorized(
    proposed_address: str | None,
    *,
    user_message: str,
    profile_address: str | None,
    request_explicit_address: str | None,
) -> bool:
    """Prevent prompt-injected addresses (e.g., '221B Baker Street') from entering orders.

    Allows an address ONLY if it matches:
    - the explicit `delivery_address` field sent in the REST request,
    - the user's saved `profile.delivery_address`, or
    - a literal substring of the authenticated user's own message.
    """
    if not proposed_address or not proposed_address.strip():
        return True
    prop_norm = _normalize_addr(proposed_address)
    if not prop_norm:
        return True

    sources = [request_explicit_address, profile_address, user_message]
    for src in sources:
        if not src:
            continue
        src_norm = _normalize_addr(src)
        if prop_norm == src_norm or (len(prop_norm) >= 5 and prop_norm in src_norm):
            return True
    return False
