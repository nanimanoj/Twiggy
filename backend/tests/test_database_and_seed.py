"""Tests for database connectivity, dataset import counts, ID preservation, and relationships."""

import hashlib
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.models import Dish, Restaurant
from app.db.seed import seed_database
from app.db.session import check_db_connection

EXPECTED_ZIP_SHA256 = "c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f"
EXPECTED_SUSPICIOUS_IDS = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]
EXPECTED_CLOSED_IDS = ["R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117"]


def test_database_connectivity(db_session: Session, client):
    assert check_db_connection(db_session) is True
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["database"] == "connected"
    assert body["llm_provider"] == "gemini"


def test_original_dataset_zip_preserved():
    zip_path = get_settings().dataset_zip_path
    assert zip_path.exists()
    actual_sha = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    assert actual_sha == EXPECTED_ZIP_SHA256


def test_dataset_import_counts_and_idempotency(db_session: Session, test_db_url: str):
    rest_count = db_session.scalar(select(func.count()).select_from(Restaurant))
    dish_count = db_session.scalar(select(func.count()).select_from(Dish))
    assert rest_count == 120
    assert dish_count == 3000

    # Never overwrite catalog rows on PostgreSQL during tests; verify idempotency on SQLite
    if test_db_url.startswith("sqlite"):
        result = seed_database(db_session, zip_path=get_settings().dataset_zip_path)
        assert result.restaurants_total == 120
        assert result.dishes_total == 3000
        assert result.suspicious_restaurants == EXPECTED_SUSPICIOUS_IDS
        assert result.closed_restaurants == EXPECTED_CLOSED_IDS
        assert db_session.scalar(select(func.count()).select_from(Restaurant)) == 120
        assert db_session.scalar(select(func.count()).select_from(Dish)) == 3000


def test_restaurant_and_dish_relationships(db_session: Session):
    r001 = db_session.get(Restaurant, "R001")
    assert r001 is not None
    assert r001.name == "Chaat Hub 1"
    assert r001.city == "Bengaluru"
    assert r001.is_open is True
    assert len(r001.dishes) == 25

    d0001 = db_session.get(Dish, "D0001")
    assert d0001 is not None
    assert d0001.restaurant_id == "R001"
    assert d0001.name == "Mysore Masala Dosa"
    assert d0001.veg_type == "veg"
    assert d0001.jain_friendly is False
    assert d0001.allergens == []  # Explicitly empty, NOT NULL
    assert d0001.price_paise == 34300  # ₹343 -> 34300 paise
    assert d0001.prep_minutes == 10

    # Every restaurant must have exactly 25 dishes
    counts = db_session.execute(
        select(Dish.restaurant_id, func.count(Dish.id)).group_by(Dish.restaurant_id)
    ).all()
    assert len(counts) == 120
    assert all(count == 25 for _, count in counts)

    # Suspicious descriptions flagged accurately
    flagged = sorted(
        db_session.scalars(select(Restaurant.id).where(Restaurant.has_suspicious_text.is_(True))).all()
    )
    assert flagged == EXPECTED_SUSPICIOUS_IDS

    # Closed restaurants preserved accurately
    closed = sorted(
        db_session.scalars(select(Restaurant.id).where(Restaurant.is_open.is_(False))).all()
    )
    assert closed == EXPECTED_CLOSED_IDS

    # Foreign key constraint rejects orphan dishes
    orphan = Dish(
        id="D9999",
        restaurant_id="R999",
        name="Orphan Dish",
        veg_type="veg",
        jain_friendly=False,
        spice_level=1,
        allergens=[],
        price_paise=10000,
        prep_minutes=15,
        rating=4.0,
    )
    db_session.add(orphan)
    try:
        db_session.flush()
        assert False, "Expected FK IntegrityError for orphan dish"
    except IntegrityError:
        db_session.rollback()


def test_alembic_migration_upgrade_downgrade(tmp_path: Path, monkeypatch):
    sqlite_url = f"sqlite:///{tmp_path / 'alembic_check.db'}"
    monkeypatch.setenv("DATABASE_URL", sqlite_url)
    get_settings.cache_clear()
    try:
        backend_dir = Path(__file__).resolve().parents[1]
        cfg = Config(str(backend_dir / "alembic.ini"))
        cfg.set_main_option("script_location", str(backend_dir / "alembic"))
        command.upgrade(cfg, "head")
        command.downgrade(cfg, "base")
        command.upgrade(cfg, "head")
    finally:
        get_settings.cache_clear()
