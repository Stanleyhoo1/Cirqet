"""Admin routes — protected by a 2-hour cookie session.

Flow: visitor lands on the obscure `/<ADMIN_PATH>/...` URL → React routes
them to the login form → they POST to `/admin/auth/login` with the shared
`ADMIN_PASSWORD` from `.env`. On match we issue a `cirqet_admin` JWT cookie
that's separate from the regular `cirqet_auth` user cookie and expires in
two hours. Every other admin endpoint requires that cookie via
`admin_required`. The user can sign out from the UI to clear it early.

Why a separate cookie / token rather than reusing the user-auth path:
  - There's exactly one admin (the founder); no user table involved.
  - Admin sessions need a much shorter TTL than 30-day user logins.
  - We refuse to honor a User-issued JWT here even if it leaks — the admin
    JWT carries `kind: "admin"` and decode rejects anything else.

The legacy `/admin/waitlist` route and the `/_int/{token}/components` HTML
dashboard previously lived here. Both were removed when the React-based
admin panel landed; the same data is now served via JSON endpoints in
`admin_stats.py`. The DB-row inspector at `/admin/tables/*` is preserved
because it's still useful for on-the-fly schema spelunking.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import MetaData, inspect, select
from sqlalchemy.orm import Session

from app.auth.admin_session import (
    admin_session_dependency,
    clear_admin_cookie,
    issue_admin_token,
    password_matches,
    set_admin_cookie,
)
from app.auth.rate_limit import _client_ip, rate_limit
from app.config import DB_VIEWER_PAGE_SIZE
from app.database import engine, get_db
from app.services.audit import record_admin_action

router = APIRouter(prefix="/admin", tags=["admin"])

# Columns the DB-row inspector must never surface to the browser, even to an
# authenticated admin. Credential material has no reason to leave the server;
# the viewer is for schema spelunking, not secret extraction. Matched by exact
# column name (case-insensitive) across every reflected table.
_REDACTED_COLUMNS = {"password_hash"}


# Re-exported under the original name so other modules (admin_stats.py)
# that import `from app.routes.admin import admin_required` keep working.
admin_required = admin_session_dependency


# ---------------------------------------------------------------------------
# Auth: login / logout / me
# ---------------------------------------------------------------------------
class AdminLoginRequest(BaseModel):
    password: str = Field(min_length=1, max_length=200)


# Tight per-IP limit on the login endpoint — protects the shared password
# against online guessing. 5 attempts per 5 minutes is plenty of head-room
# for a fat-fingered admin and still kills a brute-force script.
_admin_login_limit = rate_limit(
    bucket="admin_login", max_requests=5, window_seconds=300.0, scope="ip",
)
# Catch-all for the admin panel's DB-introspection routes. The admin cookie
# is a strong gate already, but we still cap throughput so a runaway tab or
# leaked session can't thrash the database with rapid table reflections.
_admin_browse_limit = rate_limit(
    bucket="admin_browse", max_requests=120, window_seconds=60.0, scope="ip",
)


@router.post("/auth/login")
def admin_login(
    payload: AdminLoginRequest,
    response: Response,
    _: None = Depends(_admin_login_limit),
) -> dict:
    """Verify the password and set the admin cookie.

    On a wrong password we return a generic 401 so it can't be used as an
    oracle for guessing the env var's prefix or shape.
    """
    if not password_matches(payload.password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials.",
        )
    set_admin_cookie(response, issue_admin_token())
    return {"ok": True}


@router.post("/auth/logout")
def admin_logout(response: Response) -> dict:
    """Always succeed and clear the cookie — even if the caller wasn't
    authenticated. Idempotent so the UI can wire it up to a button without
    branching on session state."""
    clear_admin_cookie(response)
    return {"ok": True}


@router.get("/auth/me")
def admin_me(_: None = Depends(admin_required)) -> dict:
    """Sentinel endpoint the React layout calls on mount to decide whether
    to render the panel or the login form. Returns 401 when the cookie is
    missing / expired / invalid (handled by the dependency)."""
    return {"authenticated": True}


@router.get("/tables")
def list_tables(
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_browse_limit),
):
    """Lightweight DB introspection — used by the table viewer in admin tools."""
    inspector = inspect(engine)
    return {"tables": inspector.get_table_names()}


@router.get("/tables/{table_name}")
def get_table_rows(
    table_name: str,
    request: Request,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=DB_VIEWER_PAGE_SIZE, ge=1, le=200),
    db: Session = Depends(get_db),
    _a: None = Depends(admin_required),
    _r: None = Depends(_admin_browse_limit),
):
    inspector = inspect(engine)
    if table_name not in inspector.get_table_names():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Table not found.")

    metadata = MetaData()
    metadata.reflect(bind=engine, only=[table_name])
    table = metadata.tables[table_name]

    offset = (page - 1) * page_size
    result_rows = db.execute(select(table).limit(page_size).offset(offset)).mappings().all()
    column_names = [column.name for column in table.columns]

    safe_rows = []
    for row in result_rows:
        row_dict = dict(row)
        for key, value in row_dict.items():
            # Never leak credential columns, regardless of table.
            if key.lower() in _REDACTED_COLUMNS:
                row_dict[key] = "[redacted]" if value is not None else None
                continue
            # Handle pgvector/numpy arrays — convert to plain lists or
            # truncate when they're too large to safely return.
            if hasattr(value, "tolist"):
                value = value.tolist()
            if isinstance(value, list) and len(value) > 10:
                row_dict[key] = f"[{len(value)} items...]"
            else:
                row_dict[key] = value
        safe_rows.append(row_dict)

    # Audit the row-level view (not the table list) so there's a record of who
    # inspected raw data. Uses its own commit inside record_admin_action.
    record_admin_action(
        db, action="tables.view", target_type="table", target_id=table_name,
        detail={"page": page}, ip=_client_ip(request),
    )

    return {
        "table": table_name,
        "columns": column_names,
        "rows": safe_rows,
        "page": page,
        "page_size": page_size,
        "has_next": len(result_rows) == page_size,
    }
