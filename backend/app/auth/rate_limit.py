"""Per-account / per-IP rate limiting.

Implements a thread-safe sliding-window counter keyed by (bucket, identity).
Identity is the authenticated user id when available, falling back to the
client IP for anonymous endpoints. Buckets are independent — a user can hit
their chat quota without it eating into their search quota.

Limiter state lives in-process. We run a single backend container, so this
is good enough; if the deployment grows a second replica the limiter would
need to move to Redis. Documented here so the next reader knows.
"""
from __future__ import annotations

import os
import threading
import time
from collections import defaultdict, deque
from typing import Callable

from fastapi import Depends, HTTPException, Request, status

from app.auth.dependencies import get_current_user, get_optional_user
from app.models import User

_lock = threading.Lock()
_windows: dict[str, deque[float]] = defaultdict(deque)

# Idle-key eviction. `_windows` is keyed per (bucket, identity); the identity is
# often a client IP, so over the lifetime of the process the dict would grow one
# key per distinct IP and never shrink — a slow memory leak on the long-running
# single container. We periodically drop keys that have gone fully idle.
#
# `_max_window_seconds` tracks the largest window any caller has ever enforced.
# A key whose most-recent timestamp is older than that bound cannot hold a live
# entry for *any* configured window, so evicting it is always safe (no false
# eviction regardless of which buckets exist).
_SWEEP_EVERY = 1000  # run a sweep once per this many _enforce calls
_ops_since_sweep = 0
_max_window_seconds = 0.0


def _sweep_idle(now: float) -> None:
    """Drop fully-idle keys. Caller must hold `_lock`."""
    if _max_window_seconds <= 0:
        return
    cutoff = now - _max_window_seconds
    stale = [
        key for key, window in _windows.items()
        if not window or window[-1] < cutoff
    ]
    for key in stale:
        del _windows[key]

# Only honor X-Forwarded-For when explicitly told we're behind a trusted
# reverse proxy / CDN that overwrites the header. When the backend is
# reachable directly, anyone can spoof XFF and mint themselves a fresh
# rate-limit bucket per request — so default to the socket peer address.
TRUST_PROXY = os.getenv("TRUST_PROXY", "false").lower() == "true"


def _client_ip(request: Request) -> str:
    """Best-effort client IP. Honors X-Forwarded-For only when
    TRUST_PROXY=true (set it when deploying behind a reverse proxy).
    Falls back to request.client.host."""
    if TRUST_PROXY:
        fwd = request.headers.get("x-forwarded-for", "")
        # With exactly one trusted proxy in front, only the LAST entry is
        # trustworthy — it's the address the proxy itself appended
        # ($proxy_add_x_forwarded_for appends to whatever the client sent).
        # Taking the first entry would let a client spoof arbitrary
        # identities and mint a fresh rate-limit bucket per request.
        last = fwd.rsplit(",", 1)[-1].strip()
        if last:
            return last
    return (request.client.host if request.client else "unknown") or "unknown"


def _enforce(key: str, max_requests: int, window_seconds: float) -> None:
    global _ops_since_sweep, _max_window_seconds
    now = time.monotonic()
    cutoff = now - window_seconds
    with _lock:
        if window_seconds > _max_window_seconds:
            _max_window_seconds = window_seconds
        _ops_since_sweep += 1
        if _ops_since_sweep >= _SWEEP_EVERY:
            _ops_since_sweep = 0
            _sweep_idle(now)

        window = _windows[key]
        while window and window[0] < cutoff:
            window.popleft()
        if len(window) >= max_requests:
            retry_after = max(1, int(window[0] + window_seconds - now) + 1)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded. Try again in a moment.",
                headers={"Retry-After": str(retry_after)},
            )
        window.append(now)


def rate_limit(
    *,
    bucket: str,
    max_requests: int,
    window_seconds: float,
    scope: str = "user_or_ip",
) -> Callable[..., None]:
    """Build a FastAPI dependency that enforces a sliding-window rate limit.

    scope:
      - "user_or_ip": identify by user.id when authenticated, else client IP.
        Use this for endpoints that allow anonymous access (or where you've
        already attached `Depends(get_current_user)` separately).
      - "user":       require an authenticated user; bucket per user.id.
      - "ip":         bucket per client IP regardless of auth state — for
                      auth bootstrap endpoints (login / signup) where the
                      caller is by definition anonymous.
    """
    if scope == "user":
        def _user_dep(user: User = Depends(get_current_user)) -> None:
            _enforce(f"{bucket}:user:{user.id}", max_requests, window_seconds)
        return _user_dep

    if scope == "ip":
        def _ip_dep(request: Request) -> None:
            _enforce(f"{bucket}:ip:{_client_ip(request)}", max_requests, window_seconds)
        return _ip_dep

    if scope == "user_or_ip":
        def _hybrid_dep(
            request: Request,
            user: User | None = Depends(get_optional_user),
        ) -> None:
            ident = f"user:{user.id}" if user else f"ip:{_client_ip(request)}"
            _enforce(f"{bucket}:{ident}", max_requests, window_seconds)
        return _hybrid_dep

    raise ValueError(f"Unknown rate_limit scope: {scope}")
