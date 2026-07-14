"""Unit tests for the in-process rate limiter, including the idle-key eviction
that stops `_windows` from leaking one entry per distinct client forever."""
import pytest
from fastapi import HTTPException

from app.auth import rate_limit as rl


@pytest.fixture(autouse=True)
def _isolate_state():
    """Each test drives the module-global limiter directly; snapshot and
    restore the globals so tests don't bleed into each other."""
    with rl._lock:
        rl._windows.clear()
        saved_ops = rl._ops_since_sweep
        saved_max = rl._max_window_seconds
        rl._ops_since_sweep = 0
        rl._max_window_seconds = 0.0
    yield
    with rl._lock:
        rl._windows.clear()
        rl._ops_since_sweep = saved_ops
        rl._max_window_seconds = saved_max


def test_enforce_allows_up_to_limit_then_429():
    for _ in range(3):
        rl._enforce("bucket:ip:1.2.3.4", max_requests=3, window_seconds=60.0)
    with pytest.raises(HTTPException) as exc:
        rl._enforce("bucket:ip:1.2.3.4", max_requests=3, window_seconds=60.0)
    assert exc.value.status_code == 429
    assert "Retry-After" in exc.value.headers


def test_window_slides_open_after_expiry(monkeypatch):
    t = {"now": 1000.0}
    monkeypatch.setattr(rl.time, "monotonic", lambda: t["now"])
    for _ in range(2):
        rl._enforce("k", max_requests=2, window_seconds=10.0)
    with pytest.raises(HTTPException):
        rl._enforce("k", max_requests=2, window_seconds=10.0)
    # Advance past the window — the old hits fall out and calls are allowed.
    t["now"] += 11.0
    rl._enforce("k", max_requests=2, window_seconds=10.0)  # no raise


def test_sweep_evicts_idle_keys_but_keeps_active(monkeypatch):
    t = {"now": 1000.0}
    monkeypatch.setattr(rl.time, "monotonic", lambda: t["now"])

    # An idle key whose only hit is far in the past.
    rl._enforce("idle", max_requests=10, window_seconds=30.0)
    # Jump forward beyond the largest window ever seen so "idle" is stale.
    t["now"] += 100.0
    # A fresh, currently-active key.
    rl._enforce("active", max_requests=10, window_seconds=30.0)

    assert "idle" in rl._windows  # not swept yet
    with rl._lock:
        rl._sweep_idle(t["now"])
    assert "idle" not in rl._windows  # evicted
    assert "active" in rl._windows   # preserved


def test_periodic_sweep_runs_via_enforce(monkeypatch):
    t = {"now": 5000.0}
    monkeypatch.setattr(rl.time, "monotonic", lambda: t["now"])
    monkeypatch.setattr(rl, "_SWEEP_EVERY", 5)

    # Seed an idle key, then age it well past the max window.
    rl._enforce("stale", max_requests=100, window_seconds=20.0)
    t["now"] += 1000.0

    # Enough calls on other keys to trigger the periodic sweep.
    for i in range(5):
        rl._enforce(f"fresh:{i}", max_requests=100, window_seconds=20.0)

    assert "stale" not in rl._windows
