"""Pure-unit tests for OAuth helpers (`app.auth.oauth`)."""
from app.auth import oauth


def test_callback_url_formats_provider(monkeypatch):
    monkeypatch.setattr(oauth, "OAUTH_CALLBACK_BASE", "https://app.example.com/api/auth/oauth")
    assert oauth.callback_url("google") == "https://app.example.com/api/auth/oauth/google/callback"


def test_callback_url_strips_trailing_slash(monkeypatch):
    monkeypatch.setattr(oauth, "OAUTH_CALLBACK_BASE", "https://app.example.com/oauth/")
    assert oauth.callback_url("github") == "https://app.example.com/oauth/github/callback"


def test_is_provider_configured_rejects_unsupported_provider():
    assert oauth.is_provider_configured("twitter") is False


def test_is_provider_configured_tracks_registration():
    # Configured iff the provider is supported AND its Authlib client was
    # registered (which depends on whether the *_CLIENT_ID/SECRET env pair was
    # present at import). Assert the AND-logic against the actual client state
    # rather than assuming an unconfigured env.
    for provider in ("google", "github"):
        expected = getattr(oauth.oauth, provider, None) is not None
        assert oauth.is_provider_configured(provider) is expected
