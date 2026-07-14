"""Admin-session tests: password gate, identity separation from user auth, and
the DB-viewer credential redaction. Gated behind RUN_DB_TESTS via db_client.
"""
import pytest

ADMIN_PW = "adm1n-Sup3r$ecret!"
GOOD_PW = "Sup3r$ecretPass!"


@pytest.fixture(autouse=True)
def _set_admin_password(monkeypatch):
    # Read fresh on each login attempt by admin_session._admin_password().
    monkeypatch.setenv("ADMIN_PASSWORD", ADMIN_PW)
    yield


def test_admin_login_wrong_password_401(db_client):
    resp = db_client.post("/admin/auth/login", json={"password": "nope"})
    assert resp.status_code == 401


def test_admin_login_correct_unlocks_me(db_client):
    resp = db_client.post("/admin/auth/login", json={"password": ADMIN_PW})
    assert resp.status_code == 200
    me = db_client.get("/admin/auth/me")
    assert me.status_code == 200
    assert me.json()["authenticated"] is True


def test_user_cookie_does_not_satisfy_admin(db_client):
    # A regular user session must never unlock the admin panel.
    r = db_client.post(
        "/auth/signup",
        json={"email": "user@example.com", "name": "U", "password": GOOD_PW},
    )
    assert r.status_code == 201  # sets cirqet_auth, NOT cirqet_admin
    me = db_client.get("/admin/auth/me")
    assert me.status_code == 401


def test_table_viewer_redacts_password_hash(db_client):
    # Create a user so the users table has a row with a real hash.
    db_client.post(
        "/auth/signup",
        json={"email": "hashme@example.com", "name": "H", "password": GOOD_PW},
    )
    db_client.post("/admin/auth/login", json={"password": ADMIN_PW})

    resp = db_client.get("/admin/tables/users")
    assert resp.status_code == 200
    body = resp.json()
    assert "password_hash" in body["columns"]
    for row in body["rows"]:
        # Present as redacted, never the real argon2 hash.
        assert row["password_hash"] in ("[redacted]", None)
        if row["password_hash"] is not None:
            assert not str(row["password_hash"]).startswith("$argon2")
