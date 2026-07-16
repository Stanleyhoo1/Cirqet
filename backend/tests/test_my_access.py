"""GET /codes/my-access — the tier/expiry probe behind the in-app expiry
banner. Gated behind RUN_DB_TESTS via db_client (real auth path).
"""
from datetime import datetime, timedelta, timezone

from app.models import PromoCode, User

GOOD_PW = "Sup3r$ecretPass!"


def _signup(client, email="u@example.com"):
    r = client.post(
        "/auth/signup", json={"email": email, "name": "U", "password": GOOD_PW},
    )
    assert r.status_code == 201


def test_my_access_requires_auth(db_client):
    assert db_client.get("/codes/my-access").status_code == 401


def test_my_access_defaults_to_free(db_client):
    _signup(db_client)
    body = db_client.get("/codes/my-access").json()
    assert body == {"tier": "free", "expires_at": None, "days_remaining": None}


def test_my_access_reflects_a_redeemed_code(db_client, db):
    _signup(db_client)
    db.add(PromoCode(code="PRO-30", tier="pro", duration_days=30, is_active=True))
    db.commit()
    assert db_client.post("/codes/redeem", json={"code": "PRO-30"}).status_code == 200

    body = db_client.get("/codes/my-access").json()
    assert body["tier"] == "pro"
    assert body["expires_at"] is not None
    # now+30d rounds down to 29 whole days the instant after redemption.
    assert body["days_remaining"] in (29, 30)


def test_my_access_expired_grant_clamps_to_zero_days(db_client, db):
    """The endpoint intentionally does NOT auto-downgrade (the admin
    expire-check sweep owns that); an expired grant reads as the paid tier
    with 0 days left, which the banner renders as "trial has ended"."""
    _signup(db_client)
    user = db.query(User).filter(User.email == "u@example.com").one()
    user.current_tier = "pro"
    user.tier_expires_at = datetime.now(timezone.utc) - timedelta(days=2)
    db.commit()

    body = db_client.get("/codes/my-access").json()
    assert body["tier"] == "pro"
    assert body["days_remaining"] == 0
