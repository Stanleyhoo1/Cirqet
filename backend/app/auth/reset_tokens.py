"""Password-reset token generation + hashing.

The token is high-entropy random; we store its SHA-256 (lookup-able, unlike a
per-call-salted argon2 hash) so `reset-password` can find the row by hash.
TTL and single-use are enforced by the route against `expires_at` / `used_at`.
"""
from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone

RESET_TOKEN_TTL_SECONDS = 30 * 60  # 30 minutes


def generate_reset_token() -> str:
    """A URL-safe, high-entropy (256-bit) token to embed in the reset link."""
    return secrets.token_urlsafe(32)


def hash_reset_token(token: str) -> str:
    """SHA-256 hex of the raw token — what we store and look up by."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def reset_expiry(now: datetime | None = None) -> datetime:
    now = now or datetime.now(timezone.utc)
    return now + timedelta(seconds=RESET_TOKEN_TTL_SECONDS)
