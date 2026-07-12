"""Outbound email seam.

No real SMTP is wired yet — in dev we log the message so flows are exercisable
end-to-end. Swap the body of `_send` for a provider (SES / SendGrid / …) when
one is configured; the call sites don't change.
"""
from __future__ import annotations

import logging

log = logging.getLogger(__name__)


def _send(to: str, subject: str, body: str) -> None:
    # No provider configured → log. A real integration replaces this body.
    log.info("EMAIL to=%s subject=%s\n%s", to, subject, body)


def send_password_reset_email(to: str, reset_url: str) -> None:
    _send(
        to,
        "Reset your Cirqet password",
        (
            "Someone requested a password reset for this address.\n"
            f"Reset it (link valid 30 minutes, single use):\n{reset_url}\n"
            "If this wasn't you, you can safely ignore this email."
        ),
    )
