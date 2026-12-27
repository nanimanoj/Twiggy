"""SQLAlchemy engine and session factory configured for Neon PostgreSQL (and SQLite test fallback)."""

from collections.abc import Generator
import ssl
from typing import Any

from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.engine.url import make_url
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings


def build_engine(database_url: str) -> Engine:
    """Create a configured SQLAlchemy 2.0 Engine."""
    settings = get_settings()
    kwargs: dict[str, Any] = {"future": True, "pool_pre_ping": True}

    if database_url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
        engine = create_engine(database_url, **kwargs)

        @event.listens_for(engine, "connect")
        def _enable_sqlite_fks(dbapi_conn: Any, _: Any) -> None:
            cursor = dbapi_conn.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        return engine

    # PostgreSQL / Neon pooled & direct connections
    kwargs["pool_size"] = settings.db_pool_size
    kwargs["max_overflow"] = settings.db_max_overflow
    kwargs["pool_recycle"] = settings.db_pool_recycle_seconds

    if database_url.startswith("postgresql+pg8000"):
        url_obj = make_url(database_url)
        query = dict(url_obj.query)
        sslmode = str(query.pop("sslmode", "")).lower()
        # pg8000 does not accept libpq query params like sslmode/channel_binding directly
        query.pop("channel_binding", None)
        clean_url = url_obj.set(query=query)
        if sslmode not in {"", "disable"}:
            kwargs["connect_args"] = {"ssl_context": ssl.create_default_context()}
        return create_engine(clean_url, **kwargs)

    return create_engine(database_url, **kwargs)


_engine: Engine | None = None
_SessionLocal: sessionmaker[Session] | None = None


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        _engine = build_engine(get_settings().database_url)
    return _engine


def get_session_factory() -> sessionmaker[Session]:
    global _SessionLocal
    if _SessionLocal is None:
        _SessionLocal = sessionmaker(
            bind=get_engine(),
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
        )
    return _SessionLocal


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency providing a scoped SQLAlchemy session."""
    db = get_session_factory()()
    try:
        yield db
    finally:
        db.close()


def check_db_connection(db: Session) -> bool:
    """Verify database connectivity with a lightweight SELECT 1 probe."""
    result = db.execute(text("SELECT 1")).scalar_one()
    return result == 1
