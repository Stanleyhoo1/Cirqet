"""Admin audit-log tests: mutations + table-viewer access are recorded, and
the read view is newest-first, paginated, and admin-gated. Gated behind
RUN_DB_TESTS via db_client (real admin auth path).
"""
import pytest

from app.models import AdminAuditLog, User

ADMIN_PW = "adm1n-Sup3r$ecret!"


@pytest.fixture(autouse=True)
def _set_admin_password(monkeypatch):
    monkeypatch.setenv("ADMIN_PASSWORD", ADMIN_PW)
    yield


def _login(client):
    assert client.post("/admin/auth/login", json={"password": ADMIN_PW}).status_code == 200


def test_ban_unban_recorded(db_client, db):
    u = User(email="target@example.com", name="T", password_hash="x")
    db.add(u)
    db.commit()
    db.refresh(u)
    _login(db_client)
    assert db_client.post(f"/admin/users/{u.id}/ban").status_code == 200
    assert db_client.post(f"/admin/users/{u.id}/unban").status_code == 200

    rows = db.query(AdminAuditLog).order_by(AdminAuditLog.id).all()
    actions = [r.action for r in rows]
    assert "user.ban" in actions
    assert "user.unban" in actions
    ban = next(r for r in rows if r.action == "user.ban")
    assert ban.target_type == "user"
    assert ban.target_id == str(u.id)


def test_table_view_recorded(db_client, db):
    _login(db_client)
    assert db_client.get("/admin/tables/users").status_code == 200
    row = db.query(AdminAuditLog).filter(AdminAuditLog.action == "tables.view").one()
    assert row.target_id == "users"
    # The table LIST call must NOT be logged.
    db_client.get("/admin/tables")
    assert db.query(AdminAuditLog).filter(AdminAuditLog.action == "tables.view").count() == 1


def test_promo_create_recorded(db_client, db):
    _login(db_client)
    r = db_client.post(
        "/admin/codes", json={"tier": "pro", "duration_days": 30, "quantity": 2},
    )
    assert r.status_code == 201
    row = db.query(AdminAuditLog).filter(AdminAuditLog.action == "promo.create").one()
    assert row.detail["quantity"] == 2


def test_audit_list_newest_first_and_gated(db_client, db):
    # Unauthenticated (no admin cookie) → 401.
    assert db_client.get("/admin/audit").status_code == 401
    _login(db_client)
    db_client.get("/admin/tables/users")
    db_client.get("/admin/tables/users")

    body = db_client.get("/admin/audit").json()
    assert body["total_count"] >= 2
    timestamps = [e["created_at"] for e in body["entries"]]
    assert timestamps == sorted(timestamps, reverse=True)
