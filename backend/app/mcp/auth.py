"""Bearer-token authentication middleware and ContextVar isolation for `/mcp`."""

from collections.abc import Callable, Generator
from contextlib import contextmanager
from contextvars import ContextVar
import json
from typing import Any
import uuid

from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import resolve_authenticated_user
from app.core.exceptions import AppError
from app.db.models import User
from app.db.session import get_db

DbProvider = Callable[[], Generator[Session, None, None]]

# Stores ONLY the verified user UUID for the active HTTP request (never ORM objects/sessions)
_current_mcp_user_id: ContextVar[uuid.UUID | None] = ContextVar(
    "current_mcp_user_id", default=None
)


@contextmanager
def open_mcp_db_session(db_provider: DbProvider = get_db) -> Generator[Session, None, None]:
    """Open and cleanly close an isolated SQLAlchemy session for one auth check or tool call."""
    gen = db_provider()
    db = next(gen)
    try:
        yield db
    finally:
        try:
            next(gen)
        except StopIteration:
            pass
        else:
            gen.close()


def get_current_mcp_user(db: Session) -> User:
    """Resolve the active authenticated User (+ profile) from the current request ContextVar."""
    user_id = _current_mcp_user_id.get()
    if user_id is None:
        raise AppError(
            code="UNAUTHORIZED",
            message="Unauthenticated MCP request.",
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
    return user


def _extract_bearer_token(headers: list[tuple[bytes, bytes]]) -> str | None:
    for raw_name, raw_value in headers:
        if raw_name.lower() == b"authorization":
            decoded = raw_value.decode("latin-1").strip()
            parts = decoded.split(" ", 1)
            if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
                return parts[1].strip()
            return ""
    return None


async def _send_json_error(
    send: Any,
    *,
    status_code: int,
    code: str,
    message: str,
    details: dict[str, Any] | None = None,
) -> None:
    payload = json.dumps(
        {"error": {"code": code, "message": message, "details": details or {}}}
    ).encode("utf-8")
    headers = [
        (b"content-type", b"application/json"),
        (b"content-length", str(len(payload)).encode("ascii")),
    ]
    if status_code == status.HTTP_401_UNAUTHORIZED:
        headers.append((b"www-authenticate", b"Bearer"))
    await send({"type": "http.response.start", "status": status_code, "headers": headers})
    await send({"type": "http.response.body", "body": payload, "more_body": False})


class MCPBearerAuthMiddleware:
    """ASGI middleware enforcing Bearer JWT + DB registry auth on every `/mcp` request."""

    def __init__(self, asgi_app: Any, db_provider_getter: Callable[[], DbProvider]) -> None:
        self.asgi_app = asgi_app
        self.db_provider_getter = db_provider_getter

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http":
            await self.asgi_app(scope, receive, send)
            return

        raw_token = _extract_bearer_token(scope.get("headers", []))
        if not raw_token:
            await _send_json_error(
                send,
                status_code=status.HTTP_401_UNAUTHORIZED,
                code="UNAUTHORIZED",
                message="Missing or invalid Authorization Bearer token.",
            )
            return

        db_provider = self.db_provider_getter()
        try:
            with open_mcp_db_session(db_provider) as db:
                user, _ = resolve_authenticated_user(db, raw_token)
                verified_user_id = user.id
        except AppError as exc:
            await _send_json_error(
                send,
                status_code=exc.status_code,
                code=exc.code,
                message=exc.message,
                details=exc.details,
            )
            return
        except Exception:
            await _send_json_error(
                send,
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                code="INTERNAL_ERROR",
                message="Authentication verification failed.",
            )
            return

        # Scope strictly to this request; guaranteed reset on success, error, or cancel
        reset_token = _current_mcp_user_id.set(verified_user_id)
        try:
            await self.asgi_app(scope, receive, send)
        finally:
            _current_mcp_user_id.reset(reset_token)
