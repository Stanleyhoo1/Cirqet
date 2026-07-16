"""Saved-build CRUD + BOM CSV export, scoped to the authenticated user.

Every route is gated by `get_current_user` and ownership-checked (a build
belonging to another user 404s, not 403, so we don't leak existence). The
snapshot lives in `saved_builds` as normalized `bom_items` JSON; CSV export
renders those rows directly.
"""
from __future__ import annotations

import csv
import io
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.rate_limit import rate_limit
from app.database import get_db
from app.models import SavedBuild, User
from app.schemas.builds import (
    SavedBuildCreate,
    SavedBuildListResponse,
    SavedBuildOut,
    SavedBuildSummary,
    SavedBuildUpdate,
)

router = APIRouter(prefix="/builds", tags=["builds"])

# Per-user buckets — a saved build is always authenticated. Writes are cheaper
# than reads to abuse, but both are just DB ops so the caps are generous.
_write_limit = rate_limit(bucket="builds_write", max_requests=60, window_seconds=60.0, scope="user")
_read_limit = rate_limit(bucket="builds_read", max_requests=120, window_seconds=60.0, scope="user")
_export_limit = rate_limit(bucket="builds_export", max_requests=30, window_seconds=60.0, scope="user")


def _own_or_404(db: Session, build_ref: str, user_id: int) -> SavedBuild:
    """Resolve a path ref to an owned row. Accepts the opaque public_id
    (what URLs carry) or, for backward compatibility, the integer PK."""
    if build_ref.isdigit():
        b = db.get(SavedBuild, int(build_ref))
    else:
        b = db.scalar(select(SavedBuild).where(SavedBuild.public_id == build_ref))
    if b is None or b.user_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Build not found")
    return b


def _summary(b: SavedBuild) -> SavedBuildSummary:
    return SavedBuildSummary(
        id=b.id,
        public_id=b.public_id,
        name=b.name,
        item_count=len(b.bom_items or []),
        has_schematic=bool(b.schematic),
        created_at=b.created_at,
        updated_at=b.updated_at,
    )


@router.post("", response_model=SavedBuildOut, status_code=status.HTTP_201_CREATED)
def create_build(
    payload: SavedBuildCreate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_write_limit),
):
    b = SavedBuild(
        user_id=user.id,
        name=payload.name.strip() or "Untitled build",
        bom_items=[i.model_dump() for i in payload.bom_items],
        schematic=payload.schematic,
        source_session_id=payload.source_session_id,
    )
    db.add(b)
    db.commit()
    db.refresh(b)
    return SavedBuildOut.model_validate(b)


@router.get("", response_model=SavedBuildListResponse)
def list_builds(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_read_limit),
):
    rows = db.scalars(
        select(SavedBuild)
        .where(SavedBuild.user_id == user.id)
        .order_by(SavedBuild.updated_at.desc(), SavedBuild.id.desc())
    ).all()
    return SavedBuildListResponse(builds=[_summary(b) for b in rows])


@router.get("/{build_id}", response_model=SavedBuildOut)
def get_build(
    build_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_read_limit),
):
    return SavedBuildOut.model_validate(_own_or_404(db, build_id, user.id))


@router.patch("/{build_id}", response_model=SavedBuildOut)
def update_build(
    build_id: str,
    payload: SavedBuildUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_write_limit),
):
    b = _own_or_404(db, build_id, user.id)
    sent = payload.model_fields_set
    if "name" in sent and payload.name is not None:
        b.name = payload.name.strip() or b.name
    if "bom_items" in sent and payload.bom_items is not None:
        b.bom_items = [i.model_dump() for i in payload.bom_items]
    if "schematic" in sent:
        b.schematic = payload.schematic
    db.add(b)
    db.commit()
    db.refresh(b)
    return SavedBuildOut.model_validate(b)


@router.delete("/{build_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_build(
    build_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_write_limit),
):
    db.delete(_own_or_404(db, build_id, user.id))
    db.commit()


@router.get("/{build_id}/export.csv")
def export_build_csv(
    build_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_export_limit),
):
    """Stream the saved build's BOM as CSV: MPN, quantity, chosen supplier,
    unit price, datasheet URL. The `csv` module handles quoting/escaping."""
    b = _own_or_404(db, build_id, user.id)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["MPN", "Quantity", "Supplier", "Unit Price", "Datasheet URL"])
    for item in (b.bom_items or []):
        qty = item.get("quantity")
        price = item.get("unit_price")
        writer.writerow([
            item.get("mpn") or "",
            qty if qty is not None else "",
            item.get("supplier") or "",
            price if price is not None else "",
            item.get("datasheet_url") or "",
        ])
    buf.seek(0)

    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in (b.name or "build"))[:40] or "build"
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    filename = f"cirqet_bom_{safe}_{today}.csv"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
