"""Helpers for setting/clearing the auth cookie consistently."""
import os

from fastapi import Response

from app.auth.security import COOKIE_MAX_AGE_SECONDS, COOKIE_NAME

# Defaults to secure (HTTPS-only) whenever ENV=production so a forgotten
# COOKIE_SECURE can't ship session cookies over plaintext HTTP. Set
# COOKIE_SECURE=false explicitly only for local/dev HTTP origins.
_default_secure = "true" if os.getenv("ENV", "development") == "production" else "false"
COOKIE_SECURE = os.getenv("COOKIE_SECURE", _default_secure).lower() == "true"


def set_auth_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        max_age=COOKIE_MAX_AGE_SECONDS,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        path="/",
    )


def clear_auth_cookie(response: Response) -> None:
    response.delete_cookie(
        key=COOKIE_NAME,
        path="/",
        samesite="lax",
        secure=COOKIE_SECURE,
    )
