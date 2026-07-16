"""Pydantic schemas for server-side saved builds.

`bom_items` is a normalized list the frontend maps its find-parts run into on
save, so the server (and CSV export) never depend on find_parts' internal
shape. Every field is optional except quantity's default, since supplier data
quirks mean any single field can be missing.
"""
from datetime import datetime

from pydantic import BaseModel, Field


class BomItem(BaseModel):
    component_type: str | None = None
    role: str | None = None
    quantity: int = Field(default=1, ge=1, le=100_000)
    mpn: str | None = None
    manufacturer: str | None = None
    supplier: str | None = None
    unit_price: float | None = None
    currency: str | None = None
    datasheet_url: str | None = None
    product_url: str | None = None


class SavedBuildCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    bom_items: list[BomItem] = Field(default_factory=list)
    schematic: dict | None = None
    source_session_id: int | None = None


class SavedBuildUpdate(BaseModel):
    """PATCH semantics — only fields present in the request body are written."""
    name: str | None = Field(default=None, min_length=1, max_length=200)
    bom_items: list[BomItem] | None = None
    schematic: dict | None = None


class SavedBuildSummary(BaseModel):
    id: int
    public_id: str
    name: str
    item_count: int
    has_schematic: bool
    created_at: datetime
    updated_at: datetime


class SavedBuildOut(BaseModel):
    id: int
    public_id: str
    name: str
    bom_items: list[BomItem]
    schematic: dict | None = None
    source_session_id: int | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class SavedBuildListResponse(BaseModel):
    builds: list[SavedBuildSummary]
