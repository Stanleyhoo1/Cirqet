"""Saved-build CRUD + CSV export tests. Gated behind RUN_DB_TESTS via
db_client (real auth path). Ownership isolation is exercised by swapping the
auth cookie to a second user's JWT.
"""
from app.auth.security import COOKIE_NAME, issue_token
from app.models import User

GOOD_PW = "Sup3r$ecretPass!"
SAMPLE = {
    "name": "LED blinker",
    "bom_items": [
        {
            "mpn": "ATMEGA328P-PU",
            "quantity": 2,
            "supplier": "DigiKey",
            "unit_price": 2.5,
            "datasheet_url": "http://example.com/d.pdf",
        }
    ],
}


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


def test_build_crud_roundtrip(db_client):
    _signup(db_client)
    r = db_client.post("/builds", json=SAMPLE)
    assert r.status_code == 201
    bid = r.json()["id"]

    listing = db_client.get("/builds").json()["builds"]
    assert len(listing) == 1
    assert listing[0]["item_count"] == 1
    assert listing[0]["has_schematic"] is False

    got = db_client.get(f"/builds/{bid}").json()
    assert got["name"] == "LED blinker"
    assert got["bom_items"][0]["mpn"] == "ATMEGA328P-PU"

    r2 = db_client.patch(f"/builds/{bid}", json={"name": "Renamed"})
    assert r2.status_code == 200
    assert r2.json()["name"] == "Renamed"

    assert db_client.delete(f"/builds/{bid}").status_code == 204
    assert db_client.get(f"/builds/{bid}").status_code == 404


def test_build_requires_auth(db_client):
    # No signup → no auth cookie.
    assert db_client.get("/builds").status_code == 401
    assert db_client.post("/builds", json=SAMPLE).status_code == 401


def test_build_ownership_isolation(db_client, db):
    _signup(db_client, "owner@example.com")
    bid = db_client.post("/builds", json=SAMPLE).json()["id"]
    _become_other_user(db_client, db)
    assert db_client.get(f"/builds/{bid}").status_code == 404
    assert db_client.patch(f"/builds/{bid}", json={"name": "x"}).status_code == 404
    assert db_client.delete(f"/builds/{bid}").status_code == 404
    # The other user sees an empty list, not the owner's build.
    assert db_client.get("/builds").json()["builds"] == []


# ---------------------------------------------------------------------------
# CSV export (feature 3)
# ---------------------------------------------------------------------------
def test_export_csv_content(db_client):
    _signup(db_client, "csv@example.com")
    bid = db_client.post("/builds", json={
        "name": "Rig, v1",
        "bom_items": [
            {"mpn": "R-1k", "quantity": 3, "supplier": "LCSC",
             "unit_price": 0.01, "datasheet_url": "http://example.com/r.pdf"},
            {"mpn": "C-100n", "quantity": 5, "supplier": "TME",
             "unit_price": None, "datasheet_url": None},
        ],
    }).json()["id"]

    r = db_client.get(f"/builds/{bid}/export.csv")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/csv")
    lines = r.text.strip().splitlines()
    assert lines[0] == "MPN,Quantity,Supplier,Unit Price,Datasheet URL"
    assert lines[1] == "R-1k,3,LCSC,0.01,http://example.com/r.pdf"
    assert lines[2] == "C-100n,5,TME,,"  # blank price + datasheet
    # Comma in the build name is sanitized in the filename.
    assert "cirqet_bom_Rig__v1" in r.headers["content-disposition"]


def test_export_csv_ownership_404(db_client, db):
    _signup(db_client, "csvowner@example.com")
    bid = db_client.post("/builds", json=SAMPLE).json()["id"]
    _become_other_user(db_client, db, "csvother@example.com")
    assert db_client.get(f"/builds/{bid}/export.csv").status_code == 404
