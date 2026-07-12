"""Auth endpoints: signup, login, logout, /me, OAuth (Google + GitHub)."""
from authlib.integrations.starlette_client import OAuthError
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.cookies import clear_auth_cookie, set_auth_cookie
from app.auth.dependencies import get_current_user, is_user_banned
from app.auth.rate_limit import rate_limit
from app.auth.oauth import (
    OAUTH_SUCCESS_REDIRECT,
    callback_url,
    fetch_user_info,
    is_provider_configured,
    oauth,
)
from app.auth.reset_tokens import (
    generate_reset_token,
    hash_reset_token,
    reset_expiry,
)
from app.auth.security import (
    hash_password,
    issue_token,
    password_meets_policy,
    verify_password,
)
from app.config import FRONTEND_ORIGIN
from app.database import get_db
from app.models import OAuthIdentity, PasswordResetToken, User
from app.schemas.auth import (
    ForgotPasswordRequest,
    LoginRequest,
    MessageResponse,
    ResetPasswordRequest,
    SignupRequest,
    UpdateProfileRequest,
    UserResponse,
)
from app.services.email import send_password_reset_email

router = APIRouter(prefix="/auth", tags=["auth"])

# Anti-bruteforce: per-IP because the caller is anonymous.
# Login is the most attractive target so it gets the tightest budget.
_login_limit = rate_limit(bucket="auth_login", max_requests=10, window_seconds=300.0, scope="ip")
_signup_limit = rate_limit(bucket="auth_signup", max_requests=5, window_seconds=900.0, scope="ip")
_oauth_start_limit = rate_limit(
    bucket="auth_oauth_start", max_requests=20, window_seconds=300.0, scope="ip",
)
# Self-service export is heavy (full chat history dump). Tight per-user limit
# because legitimate use is "press the button on Profile a couple times".
_export_limit = rate_limit(bucket="auth_export", max_requests=5, window_seconds=3600.0)
_profile_limit = rate_limit(bucket="auth_profile", max_requests=30, window_seconds=60.0)
# /me is hit on every page load by the SPA. Cap is generous so SPA polling
# never trips it but a script that opens thousands of tabs (or hammers the
# endpoint as a probe) gets cut off.
_me_limit = rate_limit(bucket="auth_me", max_requests=120, window_seconds=60.0, scope="user_or_ip")
# /logout is cheap but should still bound. Per-IP because the server-side
# action is just clearing a cookie; an attacker forging logout calls would
# do it from one client.
_logout_limit = rate_limit(bucket="auth_logout", max_requests=30, window_seconds=300.0, scope="ip")
# OAuth callback talks to the provider's token endpoint — that exchange has
# real cost. 30/5min per IP is enough head-room for the legitimate "user
# clicked the button twice" but kills a script that tries to abuse our
# server as a free OAuth probe.
_oauth_callback_limit = rate_limit(
    bucket="auth_oauth_callback", max_requests=30, window_seconds=300.0, scope="ip",
)
# Password reset is anonymous (the caller forgot their password), so both
# endpoints are per-IP. forgot-password is the spammy one (triggers an email)
# so it gets the tighter budget; reset-password is guessing-resistant already
# (256-bit token) but still bounded.
_forgot_limit = rate_limit(bucket="auth_forgot", max_requests=5, window_seconds=900.0, scope="ip")
_reset_limit = rate_limit(bucket="auth_reset", max_requests=10, window_seconds=900.0, scope="ip")


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _utcnow():
    from datetime import datetime, timezone
    return datetime.now(timezone.utc)


def _login_response(response: Response, user: User) -> UserResponse:
    set_auth_cookie(response, issue_token(user.id))
    return UserResponse.model_validate(user)


def _link_or_create_oauth_user(
    db: Session,
    provider: str,
    provider_user_id: str,
    email: str | None,
    display_name: str | None,
    email_verified: bool,
) -> User:
    """Look up an existing OAuth identity or create the user + identity row.

    Account-linking is gated on `email_verified`: we only associate this OAuth
    login with a *pre-existing* account (or mint a new one keyed to the email)
    when the provider has confirmed the email belongs to the person signing in.
    An unverified email that collides with an existing account is refused rather
    than silently linked — otherwise an attacker who set a victim's address as
    an unverified profile email could take over the account.
    """
    identity = (
        db.query(OAuthIdentity)
        .filter(
            OAuthIdentity.provider == provider,
            OAuthIdentity.provider_user_id == provider_user_id,
        )
        .one_or_none()
    )
    if identity:
        # Returning identities are already trusted — the (provider, sub) pair is
        # the account's own credential, independent of the current email claim.
        return identity.user

    if not email:
        # GitHub users with no public email and no verified primary — refuse.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="OAuth provider did not return an email; cannot create an account.",
        )
    if not email_verified:
        # No verified email means we can neither trust a link to an existing
        # account nor safely claim the address for a new one.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Your email is not verified with the provider; verify it and try again.",
        )

    # Verified email — safe to link to a matching account or create one.
    user: User | None = (
        db.query(User).filter(User.email == email.lower()).one_or_none()
    )

    if user is None:
        user = User(email=email.lower(), name=display_name, role="Engineer")
        db.add(user)
        db.flush()  # populate user.id

    db.add(OAuthIdentity(
        user_id=user.id,
        provider=provider,
        provider_user_id=provider_user_id,
        email=email,
    ))
    db.commit()
    db.refresh(user)
    return user


# ---------------------------------------------------------------------------
# Email + password
# ---------------------------------------------------------------------------
@router.post("/signup", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def signup(
    payload: SignupRequest,
    response: Response,
    db: Session = Depends(get_db),
    _: None = Depends(_signup_limit),
):
    if not password_meets_policy(payload.password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password must be at least 12 characters and include a lowercase letter, "
                   "uppercase letter, number, and symbol.",
        )

    user = User(
        email=payload.email.lower(),
        name=payload.name.strip(),
        role="Engineer",
        password_hash=hash_password(payload.password),
        marketing_opt_in=bool(payload.marketing_opt_in),
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )
    db.refresh(user)
    return _login_response(response, user)


@router.post("/login", response_model=UserResponse)
def login(
    payload: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
    _: None = Depends(_login_limit),
):
    user = db.query(User).filter(User.email == payload.email.lower()).one_or_none()
    if user is None or not user.password_hash or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password.",
        )
    # Credentials are good — but if the account is banned we refuse to
    # issue a session cookie. The order matters: we check the password
    # FIRST so a probe can't enumerate banned-vs-unknown emails.
    # `is_user_banned` auto-clears expired temp bans inline, so by the
    # time it returns True we know the user is genuinely still banned.
    if is_user_banned(user, db=db):
        detail: dict[str, str | None] = {
            "code": "account_banned",
            "message": (
                "Your account has been suspended."
                if user.banned_until is None
                else f"Your account is suspended until {user.banned_until.isoformat()}."
            ),
            "banned_until": (
                user.banned_until.isoformat() if user.banned_until is not None else None
            ),
        }
        # 403 (not 401) so the frontend can distinguish a wrong-password
        # error from a banned-account refusal and flash the right message.
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)
    return _login_response(response, user)


@router.post("/forgot-password", response_model=MessageResponse)
def forgot_password(
    payload: ForgotPasswordRequest,
    db: Session = Depends(get_db),
    _: None = Depends(_forgot_limit),
):
    """Kick off a password reset. Always returns the same 200 so the endpoint
    can't be used to enumerate which emails have accounts. A token is minted
    and emailed only for a *local* account (a row with a password_hash) —
    OAuth-only users have no password to reset."""
    user = db.query(User).filter(User.email == payload.email.lower()).one_or_none()
    if user is not None and user.password_hash:
        raw = generate_reset_token()
        db.add(PasswordResetToken(
            user_id=user.id,
            token_hash=hash_reset_token(raw),
            expires_at=reset_expiry(),
        ))
        db.commit()
        reset_url = f"{FRONTEND_ORIGIN}/reset-password?token={raw}"
        send_password_reset_email(user.email, reset_url)
    return MessageResponse(
        message="If that email has an account, a reset link is on its way.",
    )


@router.post("/reset-password", response_model=MessageResponse)
def reset_password(
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db),
    _: None = Depends(_reset_limit),
):
    """Complete a password reset. Verifies the token is valid/unused/unexpired,
    enforces the password policy, sets the new hash, marks the token used, and
    invalidates the user's other outstanding tokens. No auto-login — the user
    signs in fresh with the new password."""
    if not password_meets_policy(payload.password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password must be at least 12 characters and include a lowercase letter, "
                   "uppercase letter, number, and symbol.",
        )
    now = _utcnow()
    row = (
        db.query(PasswordResetToken)
        .filter(PasswordResetToken.token_hash == hash_reset_token(payload.token))
        .one_or_none()
    )
    if row is None or row.used_at is not None or row.expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This reset link is invalid or has expired.",
        )
    user = db.get(User, row.user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This reset link is invalid or has expired.",
        )
    user.password_hash = hash_password(payload.password)
    row.used_at = now
    # Invalidate the user's other outstanding tokens so an older link in a
    # second inbox tab can't also be redeemed.
    db.query(PasswordResetToken).filter(
        PasswordResetToken.user_id == user.id,
        PasswordResetToken.used_at.is_(None),
        PasswordResetToken.id != row.id,
    ).update({PasswordResetToken.used_at: now})
    db.commit()
    return MessageResponse(
        message="Your password has been reset. You can now sign in.",
    )


@router.post("/logout", response_model=MessageResponse)
def logout(
    response: Response,
    _: None = Depends(_logout_limit),
):
    clear_auth_cookie(response)
    return MessageResponse(message="Signed out.")


@router.get("/me", response_model=UserResponse)
def me(
    user: User = Depends(get_current_user),
    _: None = Depends(_me_limit),
):
    return UserResponse.model_validate(user)


@router.get("/me/export")
def export_me(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_export_limit),
):
    """Self-serve data export for the authenticated user.

    Returns the same shape the admin "Export All" dump uses, but scoped to
    a single user — what we actually store about them server-side, since
    we don't persist a standalone search history (every search lives as a
    chat session). Pairs with the local browser data (saved parts,
    settings) that the Profile page already merges client-side.
    """
    from app.models import ChatMessage, ChatSession, OAuthIdentity

    oauth_rows = (
        db.query(OAuthIdentity)
        .filter(OAuthIdentity.user_id == user.id)
        .order_by(OAuthIdentity.created_at)
        .all()
    )
    sessions = (
        db.query(ChatSession)
        .filter(ChatSession.user_id == user.id)
        .order_by(ChatSession.id)
        .all()
    )
    session_ids = [s.id for s in sessions]
    msgs_by_session: dict[int, list[ChatMessage]] = {}
    if session_ids:
        for m in (
            db.query(ChatMessage)
            .filter(ChatMessage.session_id.in_(session_ids))
            .order_by(ChatMessage.session_id, ChatMessage.id)
            .all()
        ):
            msgs_by_session.setdefault(m.session_id, []).append(m)

    return {
        "exported_at": datetime_now_iso(),
        "user": {
            "id": user.id,
            "email": user.email,
            "name": user.name,
            "role": user.role,
            "marketing_opt_in": bool(user.marketing_opt_in),
            "member_since": user.member_since.isoformat() if user.member_since else None,
            "created_at": user.created_at.isoformat() if user.created_at else None,
        },
        "oauth_identities": [
            {
                "provider": o.provider,
                "email": o.email,
                "linked_at": o.created_at.isoformat() if o.created_at else None,
            }
            for o in oauth_rows
        ],
        "chat_sessions": [
            {
                "id": s.id,
                "kind": s.kind,
                "title": s.title,
                "created_at": s.created_at.isoformat() if s.created_at else None,
                "updated_at": s.updated_at.isoformat() if s.updated_at else None,
                "messages": [
                    {
                        "role": m.role,
                        "content": m.content,
                        "created_at": m.created_at.isoformat() if m.created_at else None,
                    }
                    for m in msgs_by_session.get(s.id, [])
                ],
            }
            for s in sessions
        ],
    }


def datetime_now_iso() -> str:
    """Tiny helper kept here to avoid pulling timezone imports into the
    auth router top-level. Used by the self-serve export."""
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat()


@router.post("/profile", response_model=UserResponse)
def update_profile(
    payload: UpdateProfileRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    _: None = Depends(_profile_limit),
):
    if payload.name is not None:
        user.name = payload.name.strip() or None
    if payload.role is not None:
        user.role = payload.role.strip() or None
    if payload.marketing_opt_in is not None:
        user.marketing_opt_in = bool(payload.marketing_opt_in)
    db.add(user)
    db.commit()
    db.refresh(user)
    return UserResponse.model_validate(user)


# ---------------------------------------------------------------------------
# OAuth
# ---------------------------------------------------------------------------
@router.get("/oauth/{provider}")
async def oauth_authorize(
    provider: str,
    request: Request,
    _: None = Depends(_oauth_start_limit),
):
    if not is_provider_configured(provider):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Provider '{provider}' is not configured.",
        )
    client = oauth.create_client(provider)
    redirect_uri = callback_url(provider)
    return await client.authorize_redirect(request, redirect_uri)


def _oauth_error_redirect(reason: str) -> RedirectResponse:
    """Bounce the user back to /login with a flash-able query flag rather
    than 500'ing them on a blank page. The Login page treats `?oauth_error=
    `network` | `provider` | `noid`` as a banner. Always lands on the
    frontend origin (parsed from OAUTH_SUCCESS_REDIRECT) so the user can
    actually see and re-try."""
    from urllib.parse import urlencode, urlparse
    parsed = urlparse(OAUTH_SUCCESS_REDIRECT)
    base = f"{parsed.scheme}://{parsed.netloc}" if parsed.netloc else ""
    return RedirectResponse(
        url=f"{base}/login?{urlencode({'oauth_error': reason})}",
        status_code=302,
    )


@router.get("/oauth/{provider}/callback")
async def oauth_callback(
    provider: str,
    request: Request,
    db: Session = Depends(get_db),
    _: None = Depends(_oauth_callback_limit),
):
    if not is_provider_configured(provider):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown provider.")

    client = oauth.create_client(provider)
    try:
        token = await client.authorize_access_token(request)
    except OAuthError as exc:
        # Provider-side rejection — usually a misconfigured client secret
        # or the user clicked "Cancel" on the consent screen. Surface as
        # a flash on /login so the user has somewhere to go.
        log = __import__("logging").getLogger(__name__)
        log.warning("OAuth provider error (%s): %s", provider, exc.description or str(exc))
        return _oauth_error_redirect("provider")
    except Exception as exc:  # noqa: BLE001
        # Catches httpx.ConnectTimeout / ConnectError / ReadTimeout when
        # the backend can't reach the provider's token endpoint. This is
        # almost always a network problem on the host (Docker container
        # has no outbound, DNS broken, firewall, etc.) — not the user's
        # fault. Log loudly so the operator can diagnose; redirect the
        # user instead of stranding them on a 500.
        log = __import__("logging").getLogger(__name__)
        log.exception("OAuth network error reaching %s: %s", provider, exc)
        return _oauth_error_redirect("network")

    provider_user_id, email, display_name, email_verified = await fetch_user_info(
        provider, token
    )
    if not provider_user_id:
        return _oauth_error_redirect("noid")

    user = _link_or_create_oauth_user(
        db, provider, provider_user_id, email, display_name, email_verified
    )

    # Same ban gate as the password-login path: a banned user must not
    # come out of OAuth with a valid session cookie. We can't raise an
    # HTTPException here because OAuth lands the user in their browser
    # — they wouldn't see a JSON body. Redirect to /login with a flag
    # the Login page knows how to render as a flash.
    if is_user_banned(user, db=db):
        from urllib.parse import urlencode
        # Strip everything past the host so we land on /login on the
        # frontend origin regardless of how OAUTH_SUCCESS_REDIRECT is
        # shaped (it points at /app/explore in dev).
        from urllib.parse import urlparse
        parsed = urlparse(OAUTH_SUCCESS_REDIRECT)
        base = f"{parsed.scheme}://{parsed.netloc}" if parsed.netloc else ""
        params: dict[str, str] = {"banned": "1"}
        if user.banned_until is not None:
            params["until"] = user.banned_until.isoformat()
        return RedirectResponse(
            url=f"{base}/login?{urlencode(params)}",
            status_code=302,
        )

    redirect = RedirectResponse(url=OAUTH_SUCCESS_REDIRECT, status_code=302)
    set_auth_cookie(redirect, issue_token(user.id))
    return redirect
