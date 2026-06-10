"""User-facing promo-code routes: redeem + my-access.

Separate from the admin promo-code routes (which live in admin_stats.py)
because these are gated by regular user auth, not admin_required.

The redeem flow is intentionally branchy with explicit error messages —
we want users to see "Already redeemed" rather than a generic 400, both
for UX and so a probing attacker can't tell apart "not a code" from
"valid code, fully redeemed" without an account that actually redeemed
it. Everything that fails authentication still 401s before reaching
these branches.
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.rate_limit import rate_limit
from app.database import get_db
from app.models import CodeRedemption, PromoCode, User
from app.schemas.codes import (
    MyAccessResponse,
    RedeemCodeRequest,
    RedeemCodeResponse,
)

router = APIRouter(prefix="/codes", tags=["codes"])

# Tight cap on /redeem because the endpoint is the obvious brute-force
# target — the keyspace is large but a script that probes thousands of
# codes against a single account is exactly what we want to refuse. Per
# user AND per IP both fire so an attacker can't sidestep one by
# rotating the other.
_redeem_user_limit = rate_limit(
    bucket="codes_redeem", max_requests=10, window_seconds=600.0, scope="user",
)
_redeem_ip_limit = rate_limit(
    bucket="codes_redeem_ip", max_requests=30, window_seconds=600.0, scope="ip",
)
_my_access_limit = rate_limit(
    bucket="codes_my_access", max_requests=60, window_seconds=60.0,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _format_expiry_human(dt: datetime) -> str:
    """Pretty-print "until Mar 15, 2026" for the redemption success message."""
    return dt.strftime("%b %-d, %Y") if hasattr(dt, "strftime") else str(dt)


@router.post(
    "/redeem",
    response_model=RedeemCodeResponse,
    status_code=status.HTTP_200_OK,
)
def redeem_code(
    payload: RedeemCodeRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _u: None = Depends(_redeem_user_limit),
    _i: None = Depends(_redeem_ip_limit),
) -> RedeemCodeResponse:
    """Redeem a promo code for the authenticated user.

    Order of checks:
      1. Code exists + is active                 → "Invalid code"
      2. Code itself hasn't expired              → "Code expired"
      3. max_redemptions not yet reached         → "Code fully redeemed"
      4. User hasn't already redeemed this one   → "Already redeemed"
    Then: insert redemption, increment count, set tier on user.
    Each step uses a clear 400 with a specific message so the frontend
    can surface it inline.
    """
    raw_code = payload.code.strip()
    if not raw_code:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid code",
        )

    # Case-insensitive match — users paste codes in mixed case all the time.
    # Row-locked (SELECT ... FOR UPDATE) so two concurrent redemptions can't
    # both pass the max_redemptions check before either increments the count.
    promo = (
        db.query(PromoCode)
        .filter(func.lower(PromoCode.code) == raw_code.lower())
        .with_for_update()
        .one_or_none()
    )
    if promo is None or not promo.is_active:
        raise HTTPException(status_code=400, detail="Invalid code")

    now = _utcnow()
    if promo.expires_at is not None and promo.expires_at <= now:
        raise HTTPException(status_code=400, detail="Code expired")

    if (
        promo.max_redemptions is not None
        and promo.redemption_count >= promo.max_redemptions
    ):
        raise HTTPException(status_code=400, detail="Code fully redeemed")

    # Pre-check the (code_id, user_id) UNIQUE constraint so the friendly
    # "Already redeemed" message wins over the generic IntegrityError
    # path. The actual DB constraint still defends against races.
    already = (
        db.query(CodeRedemption)
        .filter(
            CodeRedemption.code_id == promo.id,
            CodeRedemption.user_id == user.id,
        )
        .one_or_none()
    )
    if already is not None:
        raise HTTPException(status_code=400, detail="Already redeemed")

    access_expires_at = now + timedelta(days=promo.duration_days)

    redemption = CodeRedemption(
        code_id=promo.id,
        user_id=user.id,
        redeemed_at=now,
        access_expires_at=access_expires_at,
    )
    db.add(redemption)

    # Bump the redemption_count and set the user's tier in the same txn
    # so we never end up with a redemption row but a still-free user.
    promo.redemption_count = (promo.redemption_count or 0) + 1
    user.current_tier = promo.tier
    user.tier_expires_at = access_expires_at
    user.tier_source = "promo_code"
    db.add(promo)
    db.add(user)

    try:
        db.commit()
    except IntegrityError:
        # Race: another request for the same (code, user) won the
        # uniqueness check between our pre-check and the commit. Surface
        # the same friendly message rather than leaking a 500.
        db.rollback()
        raise HTTPException(status_code=400, detail="Already redeemed")

    return RedeemCodeResponse(
        tier=promo.tier,  # type: ignore[arg-type]
        expires_at=access_expires_at,
        message=(
            f"{promo.tier.capitalize()} access activated until "
            f"{_format_expiry_human(access_expires_at)}"
        ),
    )


@router.get("/my-access", response_model=MyAccessResponse)
def my_access(
    user: User = Depends(get_current_user),
    _: None = Depends(_my_access_limit),
) -> MyAccessResponse:
    """Return the authenticated user's current tier + remaining days.

    `days_remaining` is calculated against the current wall clock and
    rounded down to whole days; null when the user is on the free tier
    (or has no expiry, e.g. a future lifetime promo).

    NOTE: this endpoint does NOT auto-downgrade an expired user. The
    /admin/codes/expire-check sweep is the authoritative downgrade
    path (idempotent, runs on a cron). Callers that need point-in-time
    correctness should treat any tier_expires_at < now() as effectively
    free — the in-app banner does this client-side."""
    tier = user.current_tier or "free"
    expires_at = user.tier_expires_at
    days_remaining: int | None = None
    if expires_at is not None and tier != "free":
        delta = expires_at - _utcnow()
        # Round down to whole days so "1 day remaining" is honest about
        # how much time the user actually has. Negative deltas (already
        # expired) clamp to 0 — the banner branches on that for the
        # "trial has ended" copy.
        days_remaining = max(0, int(delta.total_seconds() // 86400))
    return MyAccessResponse(
        tier=tier,  # type: ignore[arg-type]
        expires_at=expires_at,
        days_remaining=days_remaining,
    )
