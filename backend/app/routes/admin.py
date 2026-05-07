"""Admin routes — protected by a shared `admin_required` dependency.

Auth is intentionally minimal: a constant header `X-Admin-Key` is matched in
constant time against `ADMIN_SECRET_KEY`. There is no separate login flow;
the URL prefix (`ADMIN_PATH`) is the second factor of obscurity. On any
mismatch we return 403 with no detail — the goal is "this URL appears not
to exist if you don't already have the key."

The legacy `/admin/waitlist` route and the `/_int/{token}/components` HTML
dashboard previously lived here. Both were removed when the React-based
admin panel landed; the same data is now served via JSON endpoints in
`admin_stats.py`. The DB-row inspector at `/admin/tables/*` is preserved
because it's still useful for on-the-fly schema spelunking.
"""
from __future__ import annotations

import os
import secrets

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy import MetaData, inspect, select
from sqlalchemy.orm import Session

from app.config import DB_VIEWER_PAGE_SIZE
from app.database import engine, get_db

router = APIRouter(prefix="/admin", tags=["admin"])


def admin_required(x_admin_key: str | None = Header(default=None)) -> None:
    """Dependency: require a matching `X-Admin-Key` header.

    The expected key lives in the env var `ADMIN_SECRET_KEY`. We use
    `secrets.compare_digest` to neutralize timing-oracle attacks on the
    comparison, and refuse to authenticate at all if the env var is empty
    (so a misconfigured deploy can't accidentally accept any request).

    On mismatch we raise 403 with no `detail` body — clients should treat
    every failure mode as "the URL doesn't exist." The Header(...) call
    has `default=None` instead of being required so a missing header
    surfaces the same 403 instead of a 422 "field required" that would
    leak the parameter's existence.
    """
    expected = os.getenv("ADMIN_SECRET_KEY", "").strip()
    provided = (x_admin_key or "").strip()
    if not expected or not provided:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)
    # Always compare equal-length encodings to keep `compare_digest` happy.
    if not secrets.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN)


@router.get("/tables")
def list_tables(_: None = Depends(admin_required)):
    """Lightweight DB introspection — used by the table viewer in admin tools."""
    inspector = inspect(engine)
    return {"tables": inspector.get_table_names()}


@router.get("/tables/{table_name}")
def get_table_rows(
    table_name: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=DB_VIEWER_PAGE_SIZE, ge=1, le=200),
    db: Session = Depends(get_db),
    _: None = Depends(admin_required),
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
            # Handle pgvector/numpy arrays — convert to plain lists or
            # truncate when they're too large to safely return.
            if hasattr(value, "tolist"):
                value = value.tolist()
            if isinstance(value, list) and len(value) > 10:
                row_dict[key] = f"[{len(value)} items...]"
            else:
                row_dict[key] = value
        safe_rows.append(row_dict)

    return {
        "table": table_name,
        "columns": column_names,
        "rows": safe_rows,
        "page": page,
        "page_size": page_size,
        "has_next": len(result_rows) == page_size,
    }
