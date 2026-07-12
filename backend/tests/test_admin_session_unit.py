"""Pure-unit tests for the admin session token + password gate
(`app.auth.admin_session`)."""
from app.auth import admin_session
from app.auth.security import issue_token


def test_password_matches_correct(monkeypatch):
    monkeypatch.setenv("ADMIN_PASSWORD", "hunter2-admin")
    assert admin_session.password_matches("hunter2-admin") is True


def test_password_matches_wrong(monkeypatch):
    monkeypatch.setenv("ADMIN_PASSWORD", "hunter2-admin")
    assert admin_session.password_matches("wrong") is False


def test_password_never_matches_when_unset(monkeypatch):
    # A missing ADMIN_PASSWORD must not authenticate anyone, even an empty input.
    monkeypatch.delenv("ADMIN_PASSWORD", raising=False)
    assert admin_session.password_matches("") is False
    assert admin_session.password_matches("anything") is False


def test_admin_token_round_trip():
    token = admin_session.issue_admin_token()
    assert admin_session.is_valid_admin_token(token) is True


def test_user_token_is_not_a_valid_admin_token():
    # A JWT minted for a User row lacks kind="admin" and must be refused.
    user_token = issue_token(1)
    assert admin_session.is_valid_admin_token(user_token) is False


def test_garbage_is_not_a_valid_admin_token():
    assert admin_session.is_valid_admin_token("garbage.token") is False
