"""Promo-code redemption tests — every branch of POST /codes/redeem plus the
user-tier side effects. Gated behind RUN_DB_TESTS via db_client (see conftest).
"""
from datetime import datetime, timedelta, timezone

from app.models import PromoCode, User

GOOD_PW = "Sup3r$ecretPass!"


def _signup(client, email="u@example.com"):
    r = client.post(
        "/auth/signup", json={"email": email, "name": "U", "password": GOOD_PW},
    )
    assert r.status_code == 201
    return r


def _make_code(db, code="WELCOME-PRO-2026", **kw):
    promo = PromoCode(
        code=code,
        tier=kw.get("tier", "pro"),
        duration_days=kw.get("duration_days", 30),
        max_redemptions=kw.get("max_redemptions", None),
        redemption_count=kw.get("redemption_count", 0),
        expires_at=kw.get("expires_at", None),
        is_active=kw.get("is_active", True),
    )
    db.add(promo)
    db.commit()
    return promo


def test_redeem_invalid_code_400(db_client):
    _signup(db_client)
    resp = db_client.post("/codes/redeem", json={"code": "NOPE-NOPE-NOPE"})
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Invalid code"


def test_redeem_valid_sets_tier(db_client, db):
    _signup(db_client)
    _make_code(db, duration_days=30, tier="pro")
    resp = db_client.post("/codes/redeem", json={"code": "welcome-pro-2026"})  # mixed case
    assert resp.status_code == 200
    body = resp.json()
    assert body["tier"] == "pro"
    # User row reflects the grant.
    db.expire_all()
    user = db.query(User).filter(User.email == "u@example.com").one()
    assert user.current_tier == "pro"
    assert user.tier_source == "promo_code"
    assert user.tier_expires_at is not None


def test_redeem_twice_already_redeemed(db_client, db):
    _signup(db_client)
    _make_code(db)
    assert db_client.post("/codes/redeem", json={"code": "WELCOME-PRO-2026"}).status_code == 200
    resp = db_client.post("/codes/redeem", json={"code": "WELCOME-PRO-2026"})
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Already redeemed"


def test_redeem_expired_code(db_client, db):
    _signup(db_client)
    _make_code(db, expires_at=datetime.now(timezone.utc) - timedelta(days=1))
    resp = db_client.post("/codes/redeem", json={"code": "WELCOME-PRO-2026"})
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Code expired"


def test_redeem_fully_redeemed_code(db_client, db):
    _signup(db_client)
    _make_code(db, max_redemptions=1, redemption_count=1)
    resp = db_client.post("/codes/redeem", json={"code": "WELCOME-PRO-2026"})
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Code fully redeemed"


def test_redeem_inactive_code_invalid(db_client, db):
    _signup(db_client)
    _make_code(db, is_active=False)
    resp = db_client.post("/codes/redeem", json={"code": "WELCOME-PRO-2026"})
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Invalid code"


def test_redeem_requires_auth(db_client):
    resp = db_client.post("/codes/redeem", json={"code": "WELCOME-PRO-2026"})
    assert resp.status_code == 401
