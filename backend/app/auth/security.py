"""Password hashing + JWT issue/verify."""
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from jose import JWTError, jwt
from passlib.context import CryptContext

# ----- password hashing -----------------------------------------------------
_pwd = CryptContext(schemes=["argon2"], deprecated="auto")


def hash_password(plain: str) -> str:
    return _pwd.hash(plain)


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return _pwd.verify(plain, hashed)
    except Exception:
        return False


# Mirror the frontend rule: 12+ chars, lower + upper + digit + symbol.
_PASSWORD_RE = re.compile(r"^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$")


def password_meets_policy(pw: str) -> bool:
    return bool(_PASSWORD_RE.match(pw))


# ----- JWT ------------------------------------------------------------------
JWT_SECRET = os.getenv("JWT_SECRET", "dev-only-change-in-prod-32+chars-please")
JWT_ALGO = "HS256"
COOKIE_NAME = "cirqet_auth"
COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60  # 30 days


def issue_token(user_id: int) -> str:
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=COOKIE_MAX_AGE_SECONDS)).timestamp()),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGO)


def decode_token(token: str) -> int | None:
    """Return the user id encoded in a valid token, or None."""
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGO])
    except JWTError:
        return None
    sub = payload.get("sub")
    if sub is None:
        return None
    try:
        return int(sub)
    except (TypeError, ValueError):
        return None
