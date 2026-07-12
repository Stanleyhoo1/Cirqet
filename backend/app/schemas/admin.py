"""Pydantic schemas for admin-only surfaces (audit log)."""
from datetime import datetime

from pydantic import BaseModel


class AdminAuditOut(BaseModel):
    id: int
    created_at: datetime
    action: str
    target_type: str | None = None
    target_id: str | None = None
    detail: dict | None = None
    ip: str | None = None

    model_config = {"from_attributes": True}


class AdminAuditListResponse(BaseModel):
    entries: list[AdminAuditOut]
    total_count: int
    page: int
    page_size: int
    total_pages: int
