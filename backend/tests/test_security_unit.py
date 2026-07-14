"""Pure-unit tests for password policy + JWT issue/verify
(`app.auth.security`)."""
from datetime import datetime, timedelta, timezone

import pytest
from jose import jwt

from app.auth import security


# ----- password policy -------------------------------------------------------
@pytest.mark.parametrize(
    "pw",
    [
        "Sup3r$ecretPass!",  # canonical good
        "Abcdefghij1$",  # exactly 12, all classes
    ],
)
def test_password_meets_policy_accepts_strong(pw):
    assert security.password_meets_policy(pw) is True


@pytest.mark.parametrize(
    "pw",
    [
        "short1$A",  # < 12 chars
        "alllowercaseletters",  # no upper/digit/symbol
        "ALLUPPERCASE123",  # no lower/symbol
        "NoSymbols1234",  # no symbol
        "nosymbolorupper1",  # missing classes
    ],
)
def test_password_meets_policy_rejects_weak(pw):
    assert security.password_meets_policy(pw) is False


# ----- JWT round-trip --------------------------------------------------------
def test_issue_then_decode_round_trip():
    token = security.issue_token(4242)
    assert security.decode_token(token) == 4242


def test_decode_rejects_tampered_token():
    token = security.issue_token(1)
    tampered = token[:-2] + ("aa" if not token.endswith("aa") else "bb")
    assert security.decode_token(tampered) is None


def test_decode_rejects_garbage():
    assert security.decode_token("not.a.jwt") is None


def test_decode_rejects_expired_token():
    now = datetime.now(timezone.utc)
    payload = {
        "sub": "7",
        "iat": int((now - timedelta(hours=2)).timestamp()),
        "exp": int((now - timedelta(hours=1)).timestamp()),  # already expired
    }
    expired = jwt.encode(payload, security.JWT_SECRET, algorithm=security.JWT_ALGO)
    assert security.decode_token(expired) is None


def test_decode_missing_sub_returns_none():
    payload = {"exp": int((datetime.now(timezone.utc) + timedelta(hours=1)).timestamp())}
    token = jwt.encode(payload, security.JWT_SECRET, algorithm=security.JWT_ALGO)
    assert security.decode_token(token) is None


# ----- secret loading --------------------------------------------------------
def test_load_jwt_secret_uses_env_when_set(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "my-explicit-secret")
    assert security._load_jwt_secret() == "my-explicit-secret"


def test_load_jwt_secret_dev_fallback(monkeypatch):
    monkeypatch.delenv("JWT_SECRET", raising=False)
    monkeypatch.setenv("ENV", "development")
    assert "dev-only" in security._load_jwt_secret()


@pytest.mark.parametrize("env", ["production", "prod", "staging"])
def test_load_jwt_secret_refuses_prod_without_secret(monkeypatch, env):
    monkeypatch.delenv("JWT_SECRET", raising=False)
    monkeypatch.setenv("ENV", env)
    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        security._load_jwt_secret()
