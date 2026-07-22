"""Admin session: a 2-hour cookie issued only to callers who can prove the
shared admin password.

This lives separately from the normal user-auth flow because:
  - There's exactly one admin (the founder), not a user table; the credential
    is the env var `ADMIN_PASSWORD`, compared in constant time.
  - The admin cookie has a much shorter lifetime (2 h) than the 30-day user
    auth cookie. An admin tab left open at a coffee shop must expire before
    the laptop hits a public Wi-Fi captive portal long enough to matter.
  - Users and admins are different identity spaces — a JWT minted for a
    `User` row should never satisfy `admin_required`. We sign the admin
    token with the same secret but include `kind: "admin"`, then refuse
    any token whose `kind` isn't that exact string.
"""
from __future__ import annotations

import os
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import Cookie, HTTPException, Response, status
from jose import JWTError, jwt

from app.auth.security import JWT_ALGO, JWT_SECRET

from app.auth.cookies import COOKIE_SECURE

ADMIN_COOKIE_NAME = "cirqet_admin"
ADMIN_COOKIE_MAX_AGE_SECONDS = 2 * 60 * 60  # 2 hours


def _admin_password() -> str:
    """Read fresh on every login attempt so rotating ADMIN_PASSWORD takes
    effect on the next sign-in without a server restart."""
    return os.getenv("ADMIN_PASSWORD", "").strip()


def password_matches(submitted: str) -> bool:
    """Constant-time comparison against the configured ADMIN_PASSWORD.

    Refuses to authenticate when the env var is empty — a missing password
    must never match anything, even a missing input.
    """
    expected = _admin_password()
    if not expected:
        return False
    # Strip the submitted value to mirror _admin_password(): a pasted secret
    # often carries a trailing newline/space, and ADMIN_PASSWORD is a shared
    # env secret (never a password with meaningful leading/trailing spaces).
    return secrets.compare_digest(
        submitted.strip().encode("utf-8"), expected.encode("utf-8"),
    )


def issue_admin_token() -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "kind": "admin",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(seconds=ADMIN_COOKIE_MAX_AGE_SECONDS)).timestamp()),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGO)


def is_valid_admin_token(token: str) -> bool:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGO])
    except JWTError:
        return False
    return payload.get("kind") == "admin"


def set_admin_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=ADMIN_COOKIE_NAME,
        value=token,
        max_age=ADMIN_COOKIE_MAX_AGE_SECONDS,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        path="/",
    )


def clear_admin_cookie(response: Response) -> None:
    response.delete_cookie(
        key=ADMIN_COOKIE_NAME,
        path="/",
        samesite="lax",
        secure=COOKIE_SECURE,
    )


def admin_session_dependency(
    cirqet_admin: str | None = Cookie(default=None, alias=ADMIN_COOKIE_NAME),
) -> None:
    """FastAPI dependency. Raises 401 unless the request carries a valid
    admin cookie. Returns nothing on success — admin endpoints don't need
    a session object, they're all-or-nothing."""
    if not cirqet_admin or not is_valid_admin_token(cirqet_admin):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Admin authentication required.",
        )
