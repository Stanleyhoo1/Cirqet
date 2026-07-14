"""Pure-unit tests for `_client_ip` (X-Forwarded-For / TRUST_PROXY handling)
and the `rate_limit` factory's scope validation."""
from types import SimpleNamespace

import pytest

from app.auth import rate_limit as rl


def _request(xff=None, peer="203.0.113.9"):
    headers = {}
    if xff is not None:
        headers["x-forwarded-for"] = xff
    client = SimpleNamespace(host=peer) if peer is not None else None
    return SimpleNamespace(headers=headers, client=client)


def test_client_ip_ignores_xff_when_proxy_untrusted(monkeypatch):
    monkeypatch.setattr(rl, "TRUST_PROXY", False)
    req = _request(xff="1.1.1.1", peer="203.0.113.9")
    assert rl._client_ip(req) == "203.0.113.9"


def test_client_ip_uses_first_xff_hop_when_trusted(monkeypatch):
    monkeypatch.setattr(rl, "TRUST_PROXY", True)
    req = _request(xff="1.1.1.1, 10.0.0.1, 10.0.0.2", peer="203.0.113.9")
    assert rl._client_ip(req) == "1.1.1.1"


def test_client_ip_trusted_but_no_xff_falls_back_to_peer(monkeypatch):
    monkeypatch.setattr(rl, "TRUST_PROXY", True)
    assert rl._client_ip(_request(xff=None, peer="203.0.113.9")) == "203.0.113.9"


def test_client_ip_unknown_when_no_client(monkeypatch):
    monkeypatch.setattr(rl, "TRUST_PROXY", False)
    assert rl._client_ip(_request(peer=None)) == "unknown"


def test_rate_limit_factory_rejects_unknown_scope():
    with pytest.raises(ValueError, match="Unknown rate_limit scope"):
        rl.rate_limit(bucket="b", max_requests=1, window_seconds=1.0, scope="bogus")


@pytest.mark.parametrize("scope", ["user", "ip", "user_or_ip"])
def test_rate_limit_factory_builds_dependency_for_known_scopes(scope):
    dep = rl.rate_limit(bucket="b", max_requests=1, window_seconds=1.0, scope=scope)
    assert callable(dep)
