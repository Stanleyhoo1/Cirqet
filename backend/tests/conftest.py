import os

import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from fastapi.testclient import TestClient
from sqlalchemy import text

# Backend app imports pull in ingestion modules during test collection. Those
# modules read supplier credentials at import time, but these tests mock the
# external calls and only need inert placeholders so collection can proceed.
_PLACEHOLDER_ENV = {
    "DIGIKEY_CLIENT_ID": "test-id",
    "DIGIKEY_CLIENT_SECRET": "test-secret",
    "MOUSER_API_KEY": "test-mouser",
    "MOUSER_SEARCH_API_KEY": "test-mouser",
    "ELEMENT14_API_KEY": "test-e14",
    "ELEMENT14_STORE_ID": "uk.farnell.com",
    "POLOLU_API_KEY": "test-pololu",
    "OPENAI_API_KEY": "test-openai",
    "TME_TOKEN": "test-tme",
    "TME_APP_SECRET": "test-tme-secret",
}

for _key, _val in _PLACEHOLDER_ENV.items():
    os.environ.setdefault(_key, _val)

from app.main import app
from app.auth.dependencies import get_current_user
import app.routes.schematic as schematic_module


def _fake_user():
    u = MagicMock()
    u.id = 1
    u.email = "test@example.com"
    return u


def _noop():
    pass


@pytest.fixture(autouse=True)
def _reset_rate_limits():
    """The rate limiter keeps process-global state that would otherwise leak
    across tests (and trip per-IP budgets after a handful of login/redeem
    calls). Reset it before every test so each starts from a clean slate."""
    from app.auth import rate_limit as rl
    with rl._lock:
        rl._windows.clear()
        rl._ops_since_sweep = 0
        # `_max_window_seconds` is a process-global high-water mark; reset it so
        # a prior test's large window (e.g. the 86400s daily chat bucket) can't
        # skew another test's idle-eviction cutoff.
        rl._max_window_seconds = 0.0
    yield


@pytest.fixture()
def client():
    # The FastAPI lifespan creates a real asyncpg pool; mock it so tests run
    # without a database.
    mock_pool = AsyncMock()
    mock_pool.close = AsyncMock()
    with patch("app.main.ingestion_db.get_pool", new=AsyncMock(return_value=mock_pool)):
        app.dependency_overrides[get_current_user] = _fake_user
        app.dependency_overrides[schematic_module._schematic_rate_limit] = _noop
        with TestClient(app) as c:
            yield c
    app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# Database-backed fixtures (auth / codes / admin tests)
#
# The ORM models use pgvector `Vector`, PG `JSONB`, and PG `UUID`, none of which
# SQLite can back — so these tests need a real Postgres with the `vector`
# extension. To avoid ever mutating a developer's real DB, they only run when
# RUN_DB_TESTS=1 (CI sets it and points DATABASE_URL at a disposable pgvector
# service). Locally, without the flag, every DB test is skipped and the
# schematic suite still runs green.
# ---------------------------------------------------------------------------
@pytest.fixture(scope="session")
def db_engine():
    if os.getenv("RUN_DB_TESTS") != "1":
        pytest.skip("RUN_DB_TESTS != 1 — needs a disposable pgvector Postgres")
    from app.database import engine, Base
    import app.models  # noqa: F401  (register the models on Base.metadata)

    with engine.begin() as conn:
        conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    Base.metadata.create_all(engine)
    return engine


@pytest.fixture()
def clean_db(db_engine):
    """Truncate every table before the test so cases are isolated."""
    from app.database import Base
    tables = [f'"{t.name}"' for t in reversed(Base.metadata.sorted_tables)]
    if tables:
        with db_engine.begin() as conn:
            conn.execute(
                text("TRUNCATE TABLE " + ", ".join(tables) + " RESTART IDENTITY CASCADE")
            )
    yield


@pytest.fixture()
def db(clean_db):
    """A SQLAlchemy session for arranging/asserting DB state directly."""
    from app.database import SessionLocal
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def db_client(clean_db):
    """TestClient that exercises the REAL auth path (no get_current_user
    override) against the test database. Routes get their own DB session via
    the default get_db dependency, which is bound to the test engine because
    DATABASE_URL points at it."""
    mock_pool = AsyncMock()
    mock_pool.close = AsyncMock()
    with patch("app.main.ingestion_db.get_pool", new=AsyncMock(return_value=mock_pool)):
        app.dependency_overrides[schematic_module._schematic_rate_limit] = _noop
        with TestClient(app) as c:
            yield c
    app.dependency_overrides.clear()
