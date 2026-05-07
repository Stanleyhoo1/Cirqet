"""FastAPI dependencies that load the current user from the auth cookie."""
from datetime import datetime, timezone

from fastapi import Cookie, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.security import COOKIE_NAME, decode_token
from app.database import get_db
from app.models import User


def is_user_banned(user: User, *, db: Session | None = None) -> bool:
    """Return True if the user is *currently* banned.

    Encodes the (banned_at, banned_until) interpretation in one place:
      - banned_at None                                        → not banned.
      - banned_at set, banned_until None                      → permanent.
      - banned_at set, banned_until in the past               → expired,
        auto-clear and return False so the user transparently regains
        access without an admin needing to flip anything manually.
      - banned_at set, banned_until in the future             → still banned.

    Auto-clear is gated on `db` being provided (the caller can decide
    whether the read context allows a write — login/auth deps do; pure
    read-only admin views don't, since they want to see "ban scheduled
    to lift in 5 minutes" rather than skip-clear-and-show-active).
    """
    if user.banned_at is None:
        return False
    if user.banned_until is None:
        return True  # permanent
    if user.banned_until > datetime.now(timezone.utc):
        return True  # still within the temporary window
    # Temp ban has expired. Clear the columns so subsequent reads are
    # cheap and the row honestly reflects the user's status.
    if db is not None:
        user.banned_at = None
        user.banned_until = None
        db.add(user)
        db.commit()
    return False


def get_optional_user(
    cirqet_auth: str | None = Cookie(default=None, alias=COOKIE_NAME),
    db: Session = Depends(get_db),
) -> User | None:
    if not cirqet_auth:
        return None
    user_id = decode_token(cirqet_auth)
    if user_id is None:
        return None
    user = db.get(User, user_id)
    # Banned users are treated as not-authenticated: their session cookie
    # may still be valid, but every protected route falls through to 401.
    # Frontend then logs them out on the next interaction. Temp bans
    # auto-clear here so an expired ban silently re-enables the account.
    if user is not None and is_user_banned(user, db=db):
        return None
    return user


def get_current_user(user: User | None = Depends(get_optional_user)) -> User:
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
        )
    return user
