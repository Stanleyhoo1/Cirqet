"""Pydantic schemas for the promo-code system.

Split from `auth.py` because codes are conceptually a separate feature
(redemption + admin management) and the field set is large enough to
deserve its own file.
"""
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field, field_validator

# Tier enum is shared between user-facing redeem responses and admin
# generate requests. Keep this list in sync with anywhere the frontend
# branches on tier name.
TierName = Literal["free", "pro", "teams"]


# --------------------------------------------------------------------------
# User-facing
# --------------------------------------------------------------------------
class RedeemCodeRequest(BaseModel):
    code: str = Field(min_length=1, max_length=64)


class RedeemCodeResponse(BaseModel):
    tier: TierName
    expires_at: datetime
    message: str


class MyAccessResponse(BaseModel):
    tier: TierName
    expires_at: datetime | None = None
    days_remaining: int | None = None


# --------------------------------------------------------------------------
# Admin
# --------------------------------------------------------------------------
class AdminCodeOut(BaseModel):
    """Single promo_code row as the admin panel sees it."""
    id: UUID
    code: str
    description: str | None
    tier: str
    duration_days: int
    max_redemptions: int | None
    redemption_count: int
    expires_at: datetime | None
    is_active: bool
    created_at: datetime
    created_by: str | None

    model_config = {"from_attributes": True}


class AdminGenerateCodesRequest(BaseModel):
    description: str | None = Field(default=None, max_length=400)
    tier: Literal["pro", "teams"]
    duration_days: int = Field(ge=1, le=3650)
    max_redemptions: int | None = Field(default=None, ge=1, le=1_000_000)
    expires_at: datetime | None = None
    created_by: str | None = Field(default=None, max_length=120)
    quantity: int = Field(default=1, ge=1, le=100)


class AdminGenerateCodesResponse(BaseModel):
    """Returns the freshly-created codes, in insertion order. The admin
    UI shows these in a copyable list right after the modal closes."""
    codes: list[AdminCodeOut]


class AdminUpdateCodeRequest(BaseModel):
    """All fields optional — PATCH semantics, only-set fields are written."""
    is_active: bool | None = None
    max_redemptions: int | None = Field(default=None, ge=0, le=1_000_000)
    expires_at: datetime | None = None
    description: str | None = Field(default=None, max_length=400)

    # Sentinel-aware: distinguish "not provided" from "set to null". We
    # treat any explicit `null` as "clear the column"; absence keeps the
    # current value. This matters for max_redemptions and expires_at.
    @field_validator("max_redemptions")
    @classmethod
    def _allow_zero(cls, v: int | None) -> int | None:
        # 0 is treated as "fully redeemed"; a sane admin probably means
        # null (unlimited) when they want no cap. Clamp 0 → null upstream.
        return v


class AdminRedemptionOut(BaseModel):
    """One redemption row for the admin slide-over panel."""
    user_id: int
    email: EmailStr | None = None
    redeemed_at: datetime
    access_expires_at: datetime


class AdminRedemptionsResponse(BaseModel):
    redemptions: list[AdminRedemptionOut]


class AdminExpireCheckResponse(BaseModel):
    """Result of a manual expire-check sweep."""
    downgraded_count: int
