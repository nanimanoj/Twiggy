"""Reusable FastAPI dependencies for DB sessions and strict JWT bearer authentication."""

from datetime import datetime, timezone
import uuid

from fastapi import Depends, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import InvalidTokenError
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.core.exceptions import AppError
from app.core.security import decode_access_token, hash_token
from app.db.models import AuthToken, User
from app.db.session import get_db

_bearer_scheme = HTTPBearer(auto_error=False)


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def resolve_authenticated_user(db: Session, raw_token: str) -> tuple[User, AuthToken]:
    """Validate raw Bearer JWT against cryptographic signature AND DB token registry.

    Shared by both FastAPI REST dependencies and the `/mcp` ASGI auth middleware.
    """
    cleaned = raw_token.strip()
    if not cleaned:
        raise AppError(
            code="UNAUTHORIZED",
            message="Missing or invalid Authorization Bearer token.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    try:
        payload = decode_access_token(cleaned)
        user_id = uuid.UUID(str(payload["sub"]))
        jti = str(payload["jti"])
    except (InvalidTokenError, ValueError, KeyError) as exc:
        raise AppError(
            code="INVALID_TOKEN",
            message="Bearer token is invalid or expired.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        ) from exc

    # populate_existing ensures we never read stale revoked_at/expires_at from the identity map
    token_row = db.execute(
        select(AuthToken)
        .where(
            AuthToken.jti == jti,
            AuthToken.user_id == user_id,
            AuthToken.token_hash == hash_token(cleaned),
        )
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()

    if token_row is None:
        raise AppError(
            code="INVALID_TOKEN",
            message="Bearer token is not recognized.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    if token_row.revoked_at is not None:
        raise AppError(
            code="TOKEN_REVOKED",
            message="Bearer token has been revoked.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    if _as_utc(token_row.expires_at) <= datetime.now(timezone.utc):
        raise AppError(
            code="TOKEN_EXPIRED",
            message="Bearer token has expired.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    user = db.execute(
        select(User)
        .options(selectinload(User.profile))
        .where(User.id == user_id)
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()

    if user is None or not user.is_active or user.profile is None:
        raise AppError(
            code="UNAUTHORIZED",
            message="Authenticated user account is inactive or unavailable.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    return user, token_row


def get_auth_context(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> tuple[User, AuthToken]:
    """Validate Bearer JWT against cryptographic signature AND DB token registry."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise AppError(
            code="UNAUTHORIZED",
            message="Missing or invalid Authorization Bearer token.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    return resolve_authenticated_user(db, credentials.credentials)


def get_current_user(auth: tuple[User, AuthToken] = Depends(get_auth_context)) -> User:
    """Return the authenticated active User with profile eagerly loaded."""
    return auth[0]
