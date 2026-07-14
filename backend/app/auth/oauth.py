"""OAuth client setup (Authlib) and provider-specific user-info helpers."""
import os

import httpx
from authlib.integrations.starlette_client import OAuth, OAuthError

# Where Google/GitHub should redirect users back to after authorize.
# In dev this points at the Vite proxy so the cookie lands on the
# frontend's origin (localhost:3001), not the backend's (localhost:8001).
OAUTH_CALLBACK_BASE = os.getenv(
    "OAUTH_CALLBACK_BASE", "http://localhost:3001/api/auth/oauth"
)
# Where to send the browser after a successful callback.
OAUTH_SUCCESS_REDIRECT = os.getenv("OAUTH_SUCCESS_REDIRECT", "/app/search")


def callback_url(provider: str) -> str:
    return f"{OAUTH_CALLBACK_BASE.rstrip('/')}/{provider}/callback"


oauth = OAuth()

if os.getenv("GOOGLE_CLIENT_ID") and os.getenv("GOOGLE_CLIENT_SECRET"):
    oauth.register(
        name="google",
        client_id=os.getenv("GOOGLE_CLIENT_ID"),
        client_secret=os.getenv("GOOGLE_CLIENT_SECRET"),
        server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
        client_kwargs={"scope": "openid email profile"},
    )

if os.getenv("GITHUB_CLIENT_ID") and os.getenv("GITHUB_CLIENT_SECRET"):
    oauth.register(
        name="github",
        client_id=os.getenv("GITHUB_CLIENT_ID"),
        client_secret=os.getenv("GITHUB_CLIENT_SECRET"),
        access_token_url="https://github.com/login/oauth/access_token",
        authorize_url="https://github.com/login/oauth/authorize",
        api_base_url="https://api.github.com/",
        client_kwargs={"scope": "read:user user:email"},
    )


SUPPORTED_PROVIDERS = {"google", "github"}


def is_provider_configured(provider: str) -> bool:
    return provider in SUPPORTED_PROVIDERS and getattr(oauth, provider, None) is not None


# ---------------------------------------------------------------------------
# Provider-specific user info extraction.
# Returns: (provider_user_id, email, display_name, email_verified)
#
# `email_verified` is authoritative: the caller only links an OAuth login to a
# pre-existing account when the provider has confirmed the email belongs to the
# person signing in. Never assume verification — read it from the provider.
# ---------------------------------------------------------------------------
async def fetch_user_info(
    provider: str, token: dict
) -> tuple[str, str | None, str | None, bool]:
    if provider == "google":
        # Google's OIDC userinfo is in the id_token (Authlib parses it for us).
        userinfo = token.get("userinfo")
        if not userinfo:
            client = oauth.create_client("google")
            userinfo = await client.userinfo(token=token)
        sub = str(userinfo.get("sub") or userinfo.get("id") or "")
        email = userinfo.get("email")
        name = userinfo.get("name") or userinfo.get("given_name")
        # The claim can arrive as a bool or the strings "true"/"false".
        raw_verified = userinfo.get("email_verified")
        email_verified = raw_verified is True or str(raw_verified).lower() == "true"
        return sub, email, name, bool(email and email_verified)

    if provider == "github":
        access_token = token.get("access_token")
        headers = {
            "Authorization": f"Bearer {access_token}",
            "Accept": "application/vnd.github+json",
        }
        # Resolve the email exclusively from /user/emails and require the entry
        # to be `verified`. We do NOT trust the /user profile email as proof of
        # ownership — go straight to the authoritative, per-email verified flag.
        email: str | None = None
        email_verified = False
        async with httpx.AsyncClient(timeout=10.0) as http:
            user_resp = await http.get("https://api.github.com/user", headers=headers)
            user_resp.raise_for_status()
            user = user_resp.json()

            emails_resp = await http.get(
                "https://api.github.com/user/emails", headers=headers
            )
            if emails_resp.status_code == 200:
                entries = emails_resp.json()
                # Prefer the verified primary; fall back to any verified email.
                primary = next(
                    (e for e in entries if e.get("primary") and e.get("verified")),
                    None,
                )
                chosen = primary or next(
                    (e for e in entries if e.get("verified")), None
                )
                if chosen is not None:
                    email = chosen.get("email")
                    email_verified = True
            # Last resort: the public profile email, marked UNVERIFIED so the
            # caller refuses to link it to an existing account.
            if email is None and user.get("email"):
                email = user.get("email")
                email_verified = False

        return (
            str(user.get("id")),
            email,
            user.get("name") or user.get("login"),
            email_verified,
        )

    raise OAuthError(description=f"Unsupported provider: {provider}")
