import os

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy import MetaData, inspect, select
from sqlalchemy.orm import Session

from app.config import ADMIN_API_KEY, DB_VIEWER_PAGE_SIZE
from app.database import engine, get_db
from app.models import WaitlistEntry

router = APIRouter(prefix="/admin", tags=["admin"])


def _require_admin_key(x_admin_key: str = Header(...)) -> None:
    expected_key = os.getenv("ADMIN_API_KEY", "").strip()
    if expected_key and x_admin_key != expected_key:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin key.")


@router.get("/tables")
def list_tables(db: Session = Depends(get_db), _: None = Depends(_require_admin_key)):
    inspector = inspect(engine)
    table_names = inspector.get_table_names()
    return {"tables": table_names}


@router.get("/tables/{table_name}")
def get_table_rows(
    table_name: str,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=DB_VIEWER_PAGE_SIZE, ge=1, le=200),
    db: Session = Depends(get_db),
    _: None = Depends(_require_admin_key),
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
            # Handle pgvector/numpy arrays
            if hasattr(value, "tolist"):
                value = value.tolist()
            # Truncate large lists/vectors so we don't return 1536 floats per row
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


@router.get("/waitlist")
def list_waitlist(
    db: Session = Depends(get_db),
    _: None = Depends(_require_admin_key),
):
    entries = db.query(WaitlistEntry).order_by(WaitlistEntry.created_at.desc()).all()
    return [{"email": e.email, "signed_up": e.created_at.isoformat()} for e in entries]
