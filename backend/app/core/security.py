"""Password hashing, JWT minting/verification, and cryptographic token utilities."""

from datetime import datetime, timedelta, timezone
import hashlib
import secrets
from typing import Any
import uuid

import jwt
from jwt import InvalidTokenError
from pwdlib import PasswordHash

from app.core.config import get_settings

_password_hash = PasswordHash.recommended()


def hash_password(plain_password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hash.hash(plain_password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a plaintext password against its stored Argon2id hash."""
    if not password_hash:
        return False
    return _password_hash.verify(plain_password, password_hash)


def hash_token(raw_token: str) -> str:
    """Compute SHA-256 hex digest of a bearer or confirmation token."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_secure_token(nbytes: int = 32) -> str:
    """Generate a CSPRNG URL-safe token."""
    return secrets.token_urlsafe(nbytes)


def create_access_token(user_id: uuid.UUID | str, is_eval: bool = False) -> tuple[str, str, datetime]:
    """Create a signed HS256 JWT with unique `jti` for DB-backed revocation tracking.

    Returns `(raw_token, jti, expires_at_utc)`.
    """
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=settings.jwt_expire_minutes)
    jti = uuid.uuid4().hex

    payload: dict[str, Any] = {
        "sub": str(user_id),
        "jti": jti,
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
        "typ": "access",
        "eval": is_eval,
    }
    token = jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)
    return token, jti, expires_at


def decode_access_token(raw_token: str) -> dict[str, Any]:
    """Decode and validate an HS256 JWT. Raises `InvalidTokenError` on any failure."""
    settings = get_settings()
    payload = jwt.decode(
        raw_token,
        settings.jwt_secret,
        algorithms=[settings.jwt_algorithm],
        options={"require": ["sub", "jti", "exp", "iat"]},
    )
    if payload.get("typ") != "access":
        raise InvalidTokenError("Unexpected token type.")
    return payload
