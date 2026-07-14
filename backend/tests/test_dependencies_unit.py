"""Pure-unit tests for the ban truth-table (`app.auth.dependencies.is_user_banned`)."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock

from app.auth.dependencies import is_user_banned


def _user(banned_at=None, banned_until=None):
    return SimpleNamespace(banned_at=banned_at, banned_until=banned_until)


def test_not_banned():
    assert is_user_banned(_user()) is False


def test_permanent_ban():
    assert is_user_banned(_user(banned_at=datetime.now(timezone.utc))) is True


def test_temp_ban_still_active():
    future = datetime.now(timezone.utc) + timedelta(hours=1)
    assert is_user_banned(_user(banned_at=datetime.now(timezone.utc), banned_until=future)) is True


def test_expired_temp_ban_without_db_returns_false_but_does_not_clear():
    past = datetime.now(timezone.utc) - timedelta(hours=1)
    user = _user(banned_at=datetime.now(timezone.utc) - timedelta(days=1), banned_until=past)
    assert is_user_banned(user) is False
    # No db provided → columns are left intact for read-only callers.
    assert user.banned_at is not None
    assert user.banned_until is not None


def test_expired_temp_ban_with_db_auto_clears():
    past = datetime.now(timezone.utc) - timedelta(hours=1)
    user = _user(banned_at=datetime.now(timezone.utc) - timedelta(days=1), banned_until=past)
    db = MagicMock()
    assert is_user_banned(user, db=db) is False
    assert user.banned_at is None
    assert user.banned_until is None
    db.add.assert_called_once_with(user)
    db.commit.assert_called_once()
