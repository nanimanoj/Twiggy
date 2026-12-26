"""Dedicated Fernet encryption for server-side pending confirmation tokens.

Security guarantee:
- Uses ONLY `AGENT_CONFIRMATION_ENCRYPTION_KEY` (never derived from `JWT_SECRET`).
- In production, a missing or invalid key fails startup/use immediately.
- In development/test, if unset, a random ephemeral process-local Fernet key is generated
  (tokens encrypted before restart fail closed on decrypt).
"""

from cryptography.fernet import Fernet, InvalidToken
from fastapi import status

from app.core.config import get_settings
from app.core.exceptions import AppError

_ephemeral_dev_key: bytes | None = None


def _get_fernet() -> Fernet:
    global _ephemeral_dev_key
    settings = get_settings()
    raw_key = settings.agent_confirmation_encryption_key.strip()

    if raw_key:
        try:
            return Fernet(raw_key.encode("utf-8"))
        except (ValueError, TypeError) as exc:
            raise AppError(
                code="ENCRYPTION_CONFIG_ERROR",
                message="AGENT_CONFIRMATION_ENCRYPTION_KEY is not a valid Fernet key.",
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            ) from exc

    if settings.app_env == "production":
        raise AppError(
            code="ENCRYPTION_CONFIG_ERROR",
            message="AGENT_CONFIRMATION_ENCRYPTION_KEY must be configured in production.",
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    if _ephemeral_dev_key is None:
        _ephemeral_dev_key = Fernet.generate_key()
    return Fernet(_ephemeral_dev_key)


def reset_ephemeral_key_for_tests() -> None:
    global _ephemeral_dev_key
    _ephemeral_dev_key = None


def encrypt_confirmation_token(raw_confirmation_id: str) -> str:
    """Encrypt a raw confirmation ID for server-only storage inside `chat_sessions`."""
    return _get_fernet().encrypt(raw_confirmation_id.encode("utf-8")).decode("ascii")


def decrypt_confirmation_token(encrypted_value: str) -> str:
    """Decrypt a stored confirmation token. Fails closed on key mismatch or tampering."""
    try:
        return _get_fernet().decrypt(encrypted_value.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError, TypeError) as exc:
        raise AppError(
            code="CONFIRMATION_INVALIDATED",
            message="Pending confirmation could not be verified. Please preview your order again.",
            status_code=status.HTTP_409_CONFLICT,
        ) from exc
