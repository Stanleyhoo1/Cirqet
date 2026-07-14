"""Auth endpoint tests (signup / login / ban gate).

Require a real pgvector Postgres — gated behind RUN_DB_TESTS via the db_client
fixture (see conftest). Exercise the real cookie path, no user override.
"""
from datetime import datetime, timedelta, timezone

from app.auth.security import COOKIE_NAME, hash_password
from app.models import User

GOOD_PW = "Sup3r$ecretPass!"  # 12+ chars, lower/upper/digit/symbol


def _signup(client, email="a@example.com", name="A", pw=GOOD_PW):
    return client.post(
        "/auth/signup", json={"email": email, "name": name, "password": pw},
    )


def test_signup_rejects_too_short_password(db_client):
    # < 12 chars is caught by the Pydantic Field(min_length=12) → 422.
    resp = _signup(db_client, pw="Ab1$xy")
    assert resp.status_code == 422


def test_signup_rejects_password_failing_policy(db_client):
    # 12+ chars but no uppercase/digit/symbol → passes the length validator,
    # fails password_meets_policy → 400.
    resp = _signup(db_client, pw="alllowercaseletters")
    assert resp.status_code == 400


def test_signup_succeeds_and_sets_cookie(db_client):
    resp = _signup(db_client)
    assert resp.status_code == 201
    body = resp.json()
    assert body["email"] == "a@example.com"
    assert COOKIE_NAME in resp.cookies
    # The freshly-issued cookie authenticates /me.
    me = db_client.get("/auth/me")
    assert me.status_code == 200
    assert me.json()["email"] == "a@example.com"


def test_signup_duplicate_email_conflicts(db_client):
    assert _signup(db_client).status_code == 201
    dup = _signup(db_client, name="B")
    assert dup.status_code == 409


def test_login_wrong_password_401(db_client):
    _signup(db_client)
    db_client.post("/auth/logout")
    resp = db_client.post(
        "/auth/login", json={"email": "a@example.com", "password": "Wr0ng$Password!"},
    )
    assert resp.status_code == 401


def test_login_correct_password_200(db_client):
    _signup(db_client)
    db_client.post("/auth/logout")
    resp = db_client.post(
        "/auth/login", json={"email": "a@example.com", "password": GOOD_PW},
    )
    assert resp.status_code == 200
    assert COOKIE_NAME in resp.cookies


def test_login_banned_account_403_after_correct_password(db_client, db):
    _signup(db_client, email="banned@example.com")
    db_client.post("/auth/logout")
    # Permanently ban the account.
    user = db.query(User).filter(User.email == "banned@example.com").one()
    user.banned_at = datetime.now(timezone.utc)
    user.banned_until = None
    db.commit()

    resp = db_client.post(
        "/auth/login", json={"email": "banned@example.com", "password": GOOD_PW},
    )
    assert resp.status_code == 403
    assert resp.json()["detail"]["code"] == "account_banned"


def test_expired_temp_ban_auto_clears_on_login(db_client, db):
    _signup(db_client, email="temp@example.com")
    db_client.post("/auth/logout")
    user = db.query(User).filter(User.email == "temp@example.com").one()
    user.banned_at = datetime.now(timezone.utc) - timedelta(days=2)
    user.banned_until = datetime.now(timezone.utc) - timedelta(hours=1)  # already lifted
    db.commit()

    resp = db_client.post(
        "/auth/login", json={"email": "temp@example.com", "password": GOOD_PW},
    )
    assert resp.status_code == 200
    # Columns were cleared by is_user_banned.
    db.expire_all()
    user = db.query(User).filter(User.email == "temp@example.com").one()
    assert user.banned_at is None
    assert user.banned_until is None


def test_wrong_password_on_banned_account_still_401(db_client, db):
    """Password is checked before the ban gate, so a banned account with a bad
    password reveals nothing (can't enumerate banned-vs-unknown emails)."""
    _signup(db_client, email="banned2@example.com")
    db_client.post("/auth/logout")
    user = db.query(User).filter(User.email == "banned2@example.com").one()
    user.banned_at = datetime.now(timezone.utc)
    db.commit()

    resp = db_client.post(
        "/auth/login", json={"email": "banned2@example.com", "password": "Wr0ng$Password!"},
    )
    assert resp.status_code == 401
