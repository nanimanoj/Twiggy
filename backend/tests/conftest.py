"""Pytest fixtures for Twiggy Genie backend tests.

Database safety guarantees:
- NEVER falls back to `DATABASE_URL` (the main Neon branch).
- Defaults to an isolated temporary SQLite file when `TEST_DATABASE_URL` is unset.
- Refuses to run if `TEST_DATABASE_URL` matches `DATABASE_URL`.
- Never drops tables on PostgreSQL unless `ALLOW_TEST_DB_DROP=true` is explicitly set.
- Never seeds or overwrites existing PostgreSQL catalog data (`restaurants`, `dishes`).
- Tracks and cleans up only synthetic user IDs created during each test.
"""

from collections.abc import Generator
import os
import uuid

from cryptography.fernet import Fernet
from dotenv import dotenv_values
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, delete, event, func, select
from sqlalchemy.orm import Session, sessionmaker

# Ensure deterministic test environment settings before importing app modules
os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("JWT_SECRET", "test-secret-key-with-at-least-32-characters-1234")
os.environ.setdefault("AGENT_CONFIRMATION_ENCRYPTION_KEY", Fernet.generate_key().decode("ascii"))
os.environ.setdefault("TAX_RATE_PERCENT", "0")
os.environ.setdefault("DELIVERY_FEE_RUPEES", "30")

from app.core.config import PROJECT_ROOT, get_settings, normalize_database_url
from app.db.base import Base
from app.db import models  # noqa: F401
from app.db.models import User
from app.db.seed import seed_database
from app.db.session import get_db
from app.main import create_app


def _configured_main_database_url() -> str | None:
    """Return normalized main DATABASE_URL from env or .env (without logging it)."""
    env_main = os.getenv("DATABASE_URL")
    if env_main:
        return normalize_database_url(env_main)
    env_file = PROJECT_ROOT / ".env"
    if env_file.exists():
        raw = dotenv_values(env_file).get("DATABASE_URL")
        if raw:
            return normalize_database_url(str(raw))
    return None


@pytest.fixture(scope="session")
def test_db_url(tmp_path_factory: pytest.TempPathFactory) -> str:
    env_test_url = os.getenv("TEST_DATABASE_URL")
    if env_test_url and env_test_url.strip():
        normalized_test = normalize_database_url(env_test_url)
        normalized_main = _configured_main_database_url()
        if normalized_main and normalized_test == normalized_main:
            raise pytest.UsageError(
                "REFUSING TO RUN: TEST_DATABASE_URL matches DATABASE_URL. "
                "Point TEST_DATABASE_URL to a separate Neon test branch."
            )
        return normalized_test

    db_file = tmp_path_factory.mktemp("twiggy_test_db") / "test.db"
    return f"sqlite:///{db_file}"


@pytest.fixture(scope="session")
def test_engine(test_db_url: str):
    is_sqlite = test_db_url.startswith("sqlite")
    kwargs = {"future": True}
    if is_sqlite:
        kwargs["connect_args"] = {"check_same_thread": False}
    else:
        kwargs["pool_pre_ping"] = True

    engine = create_engine(test_db_url, **kwargs)

    if is_sqlite:
        @event.listens_for(engine, "connect")
        def _fk_pragma(dbapi_conn, _):
            cursor = dbapi_conn.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    allow_drop = os.getenv("ALLOW_TEST_DB_DROP", "false").lower() == "true"

    if is_sqlite or allow_drop:
        Base.metadata.drop_all(bind=engine)
        Base.metadata.create_all(bind=engine)
    yield engine
    if is_sqlite or allow_drop:
        Base.metadata.drop_all(bind=engine)
    engine.dispose()


@pytest.fixture(scope="session")
def seeded_engine(test_engine, test_db_url: str):
    """Seed only on temporary SQLite. On PostgreSQL, verify catalog exists without modifying it."""
    session_factory = sessionmaker(bind=test_engine, autoflush=False, autocommit=False)
    with session_factory() as session:
        if test_db_url.startswith("sqlite"):
            seed_database(session, zip_path=get_settings().dataset_zip_path)
        else:
            rest_count = session.scalar(select(func.count()).select_from(models.Restaurant))
            dish_count = session.scalar(select(func.count()).select_from(models.Dish))
            if rest_count != 120 or dish_count != 3000:
                raise pytest.UsageError(
                    f"PostgreSQL test branch catalog is incomplete (restaurants={rest_count}, "
                    f"dishes={dish_count}). Run alembic upgrade head and python -m app.db.seed "
                    f"against the TEST branch before running pytest."
                )
    return test_engine


@pytest.fixture()
def db_session(seeded_engine) -> Generator[Session, None, None]:
    session_factory = sessionmaker(
        bind=seeded_engine,
        autoflush=False,
        autocommit=False,
        expire_on_commit=False,
    )
    session = session_factory()
    try:
        yield session
    finally:
        session.rollback()
        session.close()


@pytest.fixture()
def synthetic_user_ids(seeded_engine) -> Generator[list[uuid.UUID], None, None]:
    """Track synthetic User IDs created by a test and delete ONLY those rows on teardown."""
    created_ids: list[uuid.UUID] = []
    yield created_ids
    if not created_ids:
        return
    session_factory = sessionmaker(bind=seeded_engine, autoflush=False, autocommit=False)
    with session_factory() as cleanup_session:
        # Cascade removes user_profiles, auth_tokens, carts, cart_items, order_confirmations, orders
        cleanup_session.execute(delete(User).where(User.id.in_(created_ids)))
        cleanup_session.commit()


@pytest.fixture()
def client(db_session: Session) -> Generator[TestClient, None, None]:
    app = create_app()

    def _override_get_db() -> Generator[Session, None, None]:
        yield db_session

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
