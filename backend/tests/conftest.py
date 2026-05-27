import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from fastapi.testclient import TestClient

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
