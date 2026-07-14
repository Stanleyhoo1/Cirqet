"""Mocked-integration tests for the waitlist and vectors routes.

DB access is replaced with a MagicMock session via dependency_overrides, and
the admin gate is toggled per-test. No real Postgres needed (these run outside
the RUN_DB_TESTS gate)."""
from unittest.mock import MagicMock

import pytest
from sqlalchemy.exc import IntegrityError

from app.main import app
from app.database import get_db
from app.auth.admin_session import admin_session_dependency


@pytest.fixture()
def mock_db():
    return MagicMock()


@pytest.fixture(autouse=True)
def _override_db(client, mock_db):
    # `client` (from conftest) sets up the TestClient and clears overrides on
    # teardown; we just add a get_db override on top of it.
    app.dependency_overrides[get_db] = lambda: mock_db
    yield


# ----- waitlist --------------------------------------------------------------
def test_waitlist_join_success(client, mock_db):
    resp = client.post("/waitlist", json={"email": "New@Example.com"})
    assert resp.status_code == 201
    assert "list" in resp.json()["message"].lower()
    mock_db.add.assert_called_once()
    mock_db.commit.assert_called_once()


def test_waitlist_rejects_invalid_email(client):
    resp = client.post("/waitlist", json={"email": "not-an-email"})
    assert resp.status_code == 422


def test_waitlist_duplicate_email_still_201(client, mock_db):
    # A duplicate trips IntegrityError on commit; the route swallows it and
    # returns the same success response (no email enumeration).
    mock_db.commit.side_effect = IntegrityError("dup", None, Exception())
    resp = client.post("/waitlist", json={"email": "dupe@example.com"})
    assert resp.status_code == 201
    mock_db.rollback.assert_called_once()


# ----- vectors (admin-gated) -------------------------------------------------
_EMBEDDING = [0.0] * 1536


def test_vectors_upsert_requires_admin(client):
    # No admin cookie / override → the admin gate rejects with 401.
    resp = client.post(
        "/vectors/parts/upsert",
        json={"part_key": "k", "source": "s", "content": "c", "embedding": _EMBEDDING},
    )
    assert resp.status_code == 401


def test_vectors_upsert_creates_when_absent(client, mock_db):
    app.dependency_overrides[admin_session_dependency] = lambda: None
    mock_db.scalar.return_value = None  # no existing row
    resp = client.post(
        "/vectors/parts/upsert",
        json={"part_key": "k1", "source": "digikey", "content": "10k", "embedding": _EMBEDDING},
    )
    assert resp.status_code == 201
    assert resp.json()["message"] == "created"
    mock_db.add.assert_called_once()


def test_vectors_upsert_rejects_wrong_embedding_length(client):
    app.dependency_overrides[admin_session_dependency] = lambda: None
    resp = client.post(
        "/vectors/parts/upsert",
        json={"part_key": "k", "source": "s", "content": "c", "embedding": [0.0, 0.1]},
    )
    assert resp.status_code == 422


def test_vectors_search_returns_empty(client, mock_db):
    app.dependency_overrides[admin_session_dependency] = lambda: None
    mock_db.execute.return_value.all.return_value = []
    resp = client.post(
        "/vectors/parts/search",
        json={"embedding": _EMBEDDING, "limit": 5},
    )
    assert resp.status_code == 200
    assert resp.json() == {"results": [], "count": 0}
