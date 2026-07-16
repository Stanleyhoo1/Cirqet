"""Opaque public_id refs on saved builds + chat sessions.

URLs carry an unguessable 22-char token instead of the integer PK; routes
resolve either form (public_id, or the integer for backward compatibility)
and still ownership-check every row. The pure-format tests run everywhere;
the route tests are gated behind RUN_DB_TESTS via db_client.
"""
import string

from app.auth.security import COOKIE_NAME, issue_token
from app.models import ChatSession, User, _new_public_id

GOOD_PW = "Sup3r$ecretPass!"
SAMPLE_BUILD = {
    "name": "LED blinker",
    "bom_items": [{"mpn": "ATMEGA328P-PU", "quantity": 2, "supplier": "DigiKey"}],
}

_URLSAFE = set(string.ascii_letters + string.digits + "-_")


# ---------------------------------------------------------------------------
# Pure format checks (no DB)
# ---------------------------------------------------------------------------
def test_new_public_id_format():
    pid = _new_public_id()
    assert len(pid) == 22  # token_urlsafe(16) → 22 chars / 128 bits
    assert set(pid) <= _URLSAFE


def test_new_public_ids_are_unique():
    ids = {_new_public_id() for _ in range(1000)}
    assert len(ids) == 1000


# ---------------------------------------------------------------------------
# Shared arrange helpers (mirror test_builds.py)
# ---------------------------------------------------------------------------
def _signup(client, email="builder@example.com"):
    r = client.post(
        "/auth/signup", json={"email": email, "name": "B", "password": GOOD_PW},
    )
    assert r.status_code == 201


def _become_other_user(client, db, email="other@example.com"):
    other = User(email=email, name="O", password_hash="x")
    db.add(other)
    db.commit()
    db.refresh(other)
    client.cookies.set(COOKIE_NAME, issue_token(other.id))
    return other


# ---------------------------------------------------------------------------
# Saved builds
# ---------------------------------------------------------------------------
def test_build_responses_carry_public_id(db_client):
    _signup(db_client)
    created = db_client.post("/builds", json=SAMPLE_BUILD).json()
    pid = created["public_id"]
    assert len(pid) == 22 and not pid.isdigit()

    summary = db_client.get("/builds").json()["builds"][0]
    assert summary["public_id"] == pid


def test_build_public_ids_are_distinct_per_row(db_client):
    _signup(db_client)
    a = db_client.post("/builds", json=SAMPLE_BUILD).json()
    b = db_client.post("/builds", json=SAMPLE_BUILD).json()
    assert a["public_id"] != b["public_id"]


def test_build_crud_via_public_id(db_client):
    _signup(db_client)
    created = db_client.post("/builds", json=SAMPLE_BUILD).json()
    pid, bid = created["public_id"], created["id"]

    got = db_client.get(f"/builds/{pid}").json()
    assert got["id"] == bid
    assert got["name"] == "LED blinker"

    r = db_client.patch(f"/builds/{pid}", json={"name": "Renamed"})
    assert r.status_code == 200
    assert r.json()["name"] == "Renamed"

    csv = db_client.get(f"/builds/{pid}/export.csv")
    assert csv.status_code == 200
    assert "ATMEGA328P-PU" in csv.text

    assert db_client.delete(f"/builds/{pid}").status_code == 204
    assert db_client.get(f"/builds/{pid}").status_code == 404


def test_build_integer_id_still_resolves(db_client):
    # Backward compatibility: pre-public_id links carried the PK.
    _signup(db_client)
    bid = db_client.post("/builds", json=SAMPLE_BUILD).json()["id"]
    assert db_client.get(f"/builds/{bid}").status_code == 200


def test_build_unknown_public_id_404s(db_client):
    _signup(db_client)
    assert db_client.get(f"/builds/{_new_public_id()}").status_code == 404


def test_build_public_id_is_still_ownership_checked(db_client, db):
    # Knowing the token is not enough — the row must belong to you.
    _signup(db_client, "owner@example.com")
    pid = db_client.post("/builds", json=SAMPLE_BUILD).json()["public_id"]
    _become_other_user(db_client, db)
    assert db_client.get(f"/builds/{pid}").status_code == 404
    assert db_client.patch(f"/builds/{pid}", json={"name": "x"}).status_code == 404
    assert db_client.delete(f"/builds/{pid}").status_code == 404


# ---------------------------------------------------------------------------
# Chat sessions
# ---------------------------------------------------------------------------
def _make_session(db, email="builder@example.com", **kw):
    user = db.query(User).filter(User.email == email).one()
    sess = ChatSession(
        user_id=user.id,
        kind=kw.get("kind", "build"),
        title=kw.get("title", "BLE temperature sensor"),
    )
    db.add(sess)
    db.commit()
    db.refresh(sess)
    return sess


def test_session_responses_carry_public_id(db_client, db):
    _signup(db_client)
    sess = _make_session(db)
    assert len(sess.public_id) == 22  # model default fired on insert

    summary = db_client.get("/chat/sessions").json()["sessions"][0]
    assert summary["public_id"] == sess.public_id


def test_get_session_resolves_public_id_and_integer_id(db_client, db):
    _signup(db_client)
    sess = _make_session(db)

    by_pid = db_client.get(f"/chat/sessions/{sess.public_id}")
    assert by_pid.status_code == 200
    assert by_pid.json()["id"] == sess.id
    assert by_pid.json()["public_id"] == sess.public_id

    by_int = db_client.get(f"/chat/sessions/{sess.id}")
    assert by_int.status_code == 200
    assert by_int.json()["public_id"] == sess.public_id


def test_get_session_unknown_ref_404s(db_client, db):
    _signup(db_client)
    _make_session(db)
    assert db_client.get(f"/chat/sessions/{_new_public_id()}").status_code == 404


def test_session_public_id_is_still_ownership_checked(db_client, db):
    _signup(db_client, "owner@example.com")
    sess = _make_session(db, "owner@example.com")
    _become_other_user(db_client, db)
    assert db_client.get(f"/chat/sessions/{sess.public_id}").status_code == 404
    assert db_client.get(f"/chat/sessions/{sess.id}").status_code == 404
