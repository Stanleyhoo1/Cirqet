"""Auth endpoints: signup, login, logout, /me, OAuth (Google + GitHub)."""
from authlib.integrations.starlette_client import OAuthError
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.cookies import clear_auth_cookie, set_auth_cookie
from app.auth.dependencies import get_current_user
from app.auth.oauth import (
    OAUTH_SUCCESS_REDIRECT,
    callback_url,
    fetch_user_info,
    is_provider_configured,
    oauth,
)
from app.auth.security import (
    hash_password,
    issue_token,
    password_meets_policy,
    verify_password,
)
from app.database import get_db
from app.models import OAuthIdentity, User
from app.schemas.auth import (
    LoginRequest,
    MessageResponse,
    SignupRequest,
    UpdateProfileRequest,
    UserResponse,
)

router = APIRouter(prefix="/auth", tags=["auth"])


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _login_response(response: Response, user: User) -> UserResponse:
    set_auth_cookie(response, issue_token(user.id))
    return UserResponse.model_validate(user)


def _link_or_create_oauth_user(
    db: Session, provider: str, provider_user_id: str, email: str | None, display_name: str | None,
) -> User:
    """Look up an existing OAuth identity or create the user + identity row."""
    identity = (
        db.query(OAuthIdentity)
        .filter(
            OAuthIdentity.provider == provider,
            OAuthIdentity.provider_user_id == provider_user_id,
        )
        .one_or_none()
    )
    if identity:
        return identity.user

    # No identity row — try to find a matching user by email so we link instead
    # of creating a duplicate account.
    user: User | None = None
    if email:
        user = db.query(User).filter(User.email == email.lower()).one_or_none()

    if user is None:
        if not email:
            # GitHub users with no public email and no verified primary — refuse.
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="OAuth provider did not return an email; cannot create an account.",
            )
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
def signup(payload: SignupRequest, response: Response, db: Session = Depends(get_db)):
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
def login(payload: LoginRequest, response: Response, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower()).one_or_none()
    if user is None or not user.password_hash or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password.",
        )
    return _login_response(response, user)


@router.post("/logout", response_model=MessageResponse)
def logout(response: Response):
    clear_auth_cookie(response)
    return MessageResponse(message="Signed out.")


@router.get("/me", response_model=UserResponse)
def me(user: User = Depends(get_current_user)):
    return UserResponse.model_validate(user)


@router.post("/profile", response_model=UserResponse)
def update_profile(
    payload: UpdateProfileRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.name is not None:
        user.name = payload.name.strip() or None
    if payload.role is not None:
        user.role = payload.role.strip() or None
    db.add(user)
    db.commit()
    db.refresh(user)
    return UserResponse.model_validate(user)


# ---------------------------------------------------------------------------
# OAuth
# ---------------------------------------------------------------------------
@router.get("/oauth/{provider}")
async def oauth_authorize(provider: str, request: Request):
    if not is_provider_configured(provider):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Provider '{provider}' is not configured.",
        )
    client = oauth.create_client(provider)
    redirect_uri = callback_url(provider)
    return await client.authorize_redirect(request, redirect_uri)


@router.get("/oauth/{provider}/callback")
async def oauth_callback(provider: str, request: Request, db: Session = Depends(get_db)):
    if not is_provider_configured(provider):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown provider.")

    client = oauth.create_client(provider)
    try:
        token = await client.authorize_access_token(request)
    except OAuthError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"OAuth error: {exc.description or str(exc)}",
        )

    provider_user_id, email, display_name = await fetch_user_info(provider, token)
    if not provider_user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="OAuth provider did not return a user id.",
        )

    user = _link_or_create_oauth_user(db, provider, provider_user_id, email, display_name)

    redirect = RedirectResponse(url=OAUTH_SUCCESS_REDIRECT, status_code=302)
    set_auth_cookie(redirect, issue_token(user.id))
    return redirect
