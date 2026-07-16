"""POST /contact — the SMTP "email ourselves" relay. No DB involved; the
SMTP client is patched at the route's import site so no test opens a socket.
"""
from unittest.mock import MagicMock, patch

import pytest

VALID = {
    "email": "visitor@example.com",
    "message": "Could you add Digi-Key Japan as a supplier? It would help a lot.",
}

SMTP_ENV = {
    "SMTP_USER": "relay@example.com",
    "SMTP_PASSWORD": "app-password",
}


@pytest.fixture()
def smtp_env(monkeypatch):
    for k, v in SMTP_ENV.items():
        monkeypatch.setenv(k, v)
    for k in ("SMTP_HOST", "SMTP_PORT", "CONTACT_TO"):
        monkeypatch.delenv(k, raising=False)


@pytest.fixture()
def smtp(smtp_env):
    """Patched smtplib.SMTP; yields the connection mock (the `with` target)."""
    with patch("app.routes.contact.smtplib.SMTP") as smtp_cls:
        conn = MagicMock()
        smtp_cls.return_value.__enter__.return_value = conn
        yield conn


def test_unconfigured_smtp_returns_503(client, monkeypatch):
    monkeypatch.delenv("SMTP_USER", raising=False)
    monkeypatch.delenv("SMTP_PASSWORD", raising=False)
    r = client.post("/contact", json=VALID)
    assert r.status_code == 503
    assert "cirqetai@gmail.com" in r.json()["detail"]


def test_invalid_smtp_port_returns_503(client, smtp_env, monkeypatch):
    monkeypatch.setenv("SMTP_PORT", "not-a-port")
    r = client.post("/contact", json=VALID)
    assert r.status_code == 503


def test_validation_rejects_short_message_and_bad_email(client, smtp):
    assert client.post("/contact", json={"message": "hi"}).status_code == 422
    assert (
        client.post(
            "/contact", json={"email": "not-an-email", "message": VALID["message"]}
        ).status_code
        == 422
    )
    # Neither attempt should have reached SMTP.
    smtp.send_message.assert_not_called()


def test_send_success_builds_the_message(client, smtp):
    r = client.post("/contact", json=VALID)
    assert r.status_code == 200
    assert "Message sent" in r.json()["message"]

    # TLS is negotiated with a verifying context and we log in.
    assert smtp.starttls.call_count == 1
    assert smtp.starttls.call_args.kwargs["context"] is not None
    smtp.login.assert_called_once_with("relay@example.com", "app-password")

    msg = smtp.send_message.call_args.args[0]
    assert msg["To"] == "relay@example.com"  # CONTACT_TO defaults to SMTP_USER
    # Reply goes straight back to the visitor.
    assert msg["Reply-To"] == "visitor@example.com"
    assert VALID["message"] in msg.get_content()


def test_send_success_without_reply_address(client, smtp):
    r = client.post("/contact", json={"message": VALID["message"]})
    assert r.status_code == 200
    msg = smtp.send_message.call_args.args[0]
    assert msg["Reply-To"] is None
    assert "(not provided)" in msg.get_content()


def test_contact_to_overrides_recipient(client, smtp, monkeypatch):
    monkeypatch.setenv("CONTACT_TO", "inbox@example.com")
    client.post("/contact", json=VALID)
    msg = smtp.send_message.call_args.args[0]
    assert msg["To"] == "inbox@example.com"


def test_smtp_failure_returns_502(client, smtp):
    smtp.send_message.side_effect = OSError("connection reset")
    r = client.post("/contact", json=VALID)
    assert r.status_code == 502
    assert "cirqetai@gmail.com" in r.json()["detail"]


def test_rate_limited_after_five_messages(client, smtp):
    for _ in range(5):
        assert client.post("/contact", json=VALID).status_code == 200
    assert client.post("/contact", json=VALID).status_code == 429
