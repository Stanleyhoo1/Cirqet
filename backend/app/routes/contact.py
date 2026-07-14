"""Contact form: relays a message from the public /contact page to our own
inbox over SMTP (the "email ourselves" pattern — no third-party service).

Configure via env (see .env.example): SMTP_USER + SMTP_PASSWORD are required
(for Gmail use an app password), SMTP_HOST/SMTP_PORT default to Gmail, and
CONTACT_TO defaults to SMTP_USER. Unconfigured deployments return 503 with a
fallback address rather than silently dropping messages.
"""

import logging
import os
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field

from app.auth.rate_limit import rate_limit

logger = logging.getLogger(__name__)

router = APIRouter()

# Anonymous endpoint — bucket per IP, same posture as the waitlist.
_contact_limit = rate_limit(
    bucket="contact", max_requests=5, window_seconds=3600.0, scope="ip",
)

FALLBACK_NOTE = "Email us directly at cirqetai@gmail.com instead."


class ContactCreate(BaseModel):
    # Optional reply address; without it we can read the message but not answer.
    email: EmailStr | None = None
    message: str = Field(min_length=10, max_length=4000)


class ContactResponse(BaseModel):
    message: str


@router.post("/contact", response_model=ContactResponse, tags=["contact"])
def send_contact(
    payload: ContactCreate,
    _: None = Depends(_contact_limit),
):
    # `or` (not a getenv default) so a blank SMTP_HOST= line also falls back.
    host = os.getenv("SMTP_HOST") or "smtp.gmail.com"
    try:
        # `or` (not a getenv default) so a blank SMTP_PORT= line also falls back.
        port = int(os.getenv("SMTP_PORT") or 587)
    except ValueError:
        logger.error("invalid SMTP_PORT value %r", os.getenv("SMTP_PORT"))
        raise HTTPException(503, f"The contact form isn't set up yet. {FALLBACK_NOTE}")
    user = os.getenv("SMTP_USER")
    password = os.getenv("SMTP_PASSWORD")
    to_addr = os.getenv("CONTACT_TO") or user

    if not user or not password:
        raise HTTPException(503, f"The contact form isn't set up yet. {FALLBACK_NOTE}")

    msg = EmailMessage()
    msg["Subject"] = "New message — cirqet.ai contact form"
    msg["From"] = formataddr(("CirqetAI contact form", user))
    msg["To"] = to_addr
    if payload.email:
        # Lets "Reply" in the inbox go straight back to the visitor.
        msg["Reply-To"] = payload.email
    msg.set_content(
        f"Reply-to: {payload.email or '(not provided)'}\n\n{payload.message}"
    )

    # Sync route → FastAPI runs it in the threadpool, so blocking SMTP is fine.
    try:
        with smtplib.SMTP(host, port, timeout=15) as smtp:
            # smtplib's default STARTTLS context skips certificate
            # verification — an on-path attacker could present any cert and
            # capture the SMTP credentials. Verify against system CAs.
            smtp.starttls(context=ssl.create_default_context())
            smtp.login(user, password)
            smtp.send_message(msg)
    except Exception:
        logger.exception("contact form email send failed")
        raise HTTPException(502, f"We couldn't send your message. {FALLBACK_NOTE}")

    return ContactResponse(message="Message sent. We'll get back to you soon.")
