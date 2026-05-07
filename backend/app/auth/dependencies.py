"""FastAPI dependencies that load the current user from the auth cookie."""
from fastapi import Cookie, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.auth.security import COOKIE_NAME, decode_token
from app.database import get_db
from app.models import User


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
    # Frontend then logs them out on the next interaction.
    if user is not None and user.banned_at is not None:
        return None
    return user


def get_current_user(user: User | None = Depends(get_optional_user)) -> User:
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
        )
    return user
