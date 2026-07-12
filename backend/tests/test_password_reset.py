"""Password-reset flow tests: forgot-password (no enumeration, local-only),
reset-password (single-use, expiry, policy). Gated behind RUN_DB_TESTS via
db_client (real auth path). The email seam is patched to capture the link
so no real mail is sent.
"""
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from app.auth.security import verify_password
from app.models import PasswordResetToken, User

GOOD_PW = "Sup3r$ecretPass!"
NEW_PW = "N3w$ecretPass!!"


def _signup(client, email="reset@example.com"):
    r = client.post(
        "/auth/signup", json={"email": email, "name": "R", "password": GOOD_PW},
    )
    assert r.status_code == 201


def _forgot(client, email):
    """POST forgot-password with the email seam patched; return (resp, sent)."""
    sent: dict[str, str] = {}

    def _capture(to, url):
        sent["to"] = to
        sent["url"] = url

    with patch("app.routes.auth.send_password_reset_email", side_effect=_capture):
        resp = client.post("/auth/forgot-password", json={"email": email})
    return resp, sent


def test_forgot_unknown_email_200_no_token(db_client, db):
    resp, sent = _forgot(db_client, "nobody@example.com")
    assert resp.status_code == 200
    assert "url" not in sent
    assert db.query(PasswordResetToken).count() == 0


def test_forgot_local_user_creates_and_sends(db_client, db):
    _signup(db_client)
    resp, sent = _forgot(db_client, "reset@example.com")
    assert resp.status_code == 200
    assert "token=" in sent["url"]
    assert db.query(PasswordResetToken).count() == 1


def test_forgot_oauth_only_user_no_token(db_client, db):
    db.add(User(email="oauth@example.com", name="O", password_hash=None))
    db.commit()
    resp, sent = _forgot(db_client, "oauth@example.com")
    assert resp.status_code == 200
    assert "url" not in sent
    assert db.query(PasswordResetToken).count() == 0


def test_reset_valid_sets_password_and_single_use(db_client, db):
    _signup(db_client)
    _, sent = _forgot(db_client, "reset@example.com")
    token = sent["url"].split("token=")[1]

    r = db_client.post(
        "/auth/reset-password", json={"token": token, "password": NEW_PW},
    )
    assert r.status_code == 200

    db.expire_all()
    user = db.query(User).filter(User.email == "reset@example.com").one()
    assert verify_password(NEW_PW, user.password_hash)
    assert not verify_password(GOOD_PW, user.password_hash)

    # Second use of the same token fails (single-use).
    r2 = db_client.post(
        "/auth/reset-password", json={"token": token, "password": NEW_PW},
    )
    assert r2.status_code == 400


def test_reset_expired_token_400(db_client, db):
    _signup(db_client)
    _, sent = _forgot(db_client, "reset@example.com")
    token = sent["url"].split("token=")[1]
    # Force the token past its TTL.
    row = db.query(PasswordResetToken).one()
    row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    db.commit()

    r = db_client.post(
        "/auth/reset-password", json={"token": token, "password": NEW_PW},
    )
    assert r.status_code == 400


def test_reset_weak_password_rejected(db_client, db):
    _signup(db_client)
    _, sent = _forgot(db_client, "reset@example.com")
    token = sent["url"].split("token=")[1]
    # 12+ chars (passes schema length) but fails the complexity policy.
    r = db_client.post(
        "/auth/reset-password",
        json={"token": token, "password": "alllowercaseletters"},
    )
    assert r.status_code == 400


def test_reset_bad_token_400(db_client):
    r = db_client.post(
        "/auth/reset-password", json={"token": "x" * 40, "password": NEW_PW},
    )
    assert r.status_code == 400
