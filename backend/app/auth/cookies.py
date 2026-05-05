"""Helpers for setting/clearing the auth cookie consistently."""
import os

from fastapi import Response

from app.auth.security import COOKIE_MAX_AGE_SECONDS, COOKIE_NAME

# Set COOKIE_SECURE=true in production (requires HTTPS).
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"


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
