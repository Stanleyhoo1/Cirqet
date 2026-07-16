import secrets
from datetime import datetime, timezone
from uuid import UUID, uuid4

from pgvector.sqlalchemy import Vector
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _new_public_id() -> str:
    """Opaque URL-safe identifier (22 chars, 128 bits of randomness).

    Exposed to the frontend in place of the integer PK wherever an id lands
    in a URL — unguessable, and keeps row counts out of shareable links.
    Not a secret in itself: every route still ownership-checks the row."""
    return secrets.token_urlsafe(16)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    email: Mapped[str] = mapped_column(String(320), unique=True, nullable=False, index=True)
    name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    role: Mapped[str | None] = mapped_column(String(64), nullable=True, default="Engineer")
    # Nullable for OAuth-only users who never set a password.
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Explicit opt-in for marketing / product emails — captured at signup.
    # Defaults to False so existing rows (and OAuth signups that don't see
    # the checkbox) are treated as opted-out, matching CAN-SPAM / GDPR
    # consent-by-default expectations.
    marketing_opt_in: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false",
    )
    # Null = account is active. A timestamp means the user was banned at that
    # moment — we keep the row + their data for audit purposes; the auth
    # dependency just refuses to load banned users so any request lands on a
    # 401 the same way an unauthenticated visitor does.
    banned_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True,
    )
    # Optional ban expiry. Interpretation:
    #   banned_at IS NULL                              → not banned.
    #   banned_at IS NOT NULL AND banned_until IS NULL → permanent ban.
    #   banned_at IS NOT NULL AND banned_until > now() → temporary ban,
    #                                                    auto-clears on read.
    # Storing both columns (rather than just an expiry) lets us audit when
    # the ban started even after it's expired — useful for reasoning about
    # repeat-offender bans without growing a separate audit table.
    banned_until: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True,
    )
    member_since: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False,
    )

    # Subscription tier — driven by promo_code redemptions today, paid
    # subscriptions later. `tier_expires_at` null means perpetual (free
    # users; or future lifetime promos). The expire-check route resets
    # current_tier='free' once tier_expires_at < now.
    current_tier: Mapped[str] = mapped_column(
        String(32), nullable=False, default="free", server_default="free",
    )
    tier_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True,
    )
    tier_source: Mapped[str | None] = mapped_column(
        String(32), nullable=True,
    )  # 'promo_code' | 'paid' | None

    oauth_identities: Mapped[list["OAuthIdentity"]] = relationship(
        back_populates="user", cascade="all, delete-orphan",
    )
    code_redemptions: Mapped[list["CodeRedemption"]] = relationship(
        back_populates="user", cascade="all, delete-orphan",
    )


class OAuthIdentity(Base):
    __tablename__ = "oauth_identities"
    __table_args__ = (
        UniqueConstraint("provider", "provider_user_id", name="uq_oauth_provider_user"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False,
    )
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    provider_user_id: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False,
    )

    user: Mapped["User"] = relationship(back_populates="oauth_identities")


class ChatSession(Base):
    """A persistent conversation between a user and the LLM, scoped to one
    workflow kind (component search OR project build)."""
    __tablename__ = "chat_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    public_id: Mapped[str] = mapped_column(
        String(22), unique=True, index=True, nullable=False, default=_new_public_id,
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False,
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)  # 'search' | 'build'
    title: Mapped[str] = mapped_column(String(200), nullable=False, default="New conversation")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False, index=True,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False,
    )
    # Cached schematic netlist for this build (nodes/nets/warnings/validation
    # errors). Generated on demand from the session's latest find_parts result
    # and regeneratable — see POST /chat/sessions/{id}/schematic. NULL until
    # the user first generates one.
    schematic: Mapped[dict | None] = mapped_column(JSONB, nullable=True)

    messages: Mapped[list["ChatMessage"]] = relationship(
        back_populates="session",
        cascade="all, delete-orphan",
        order_by="ChatMessage.id",
    )


class ChatMessage(Base):
    """One turn in a ChatSession. role is 'user' | 'assistant' | 'tool'.
    `payload` holds tool-call arguments or tool-result data so we don't re-run
    the underlying searches when the user revisits an old session."""
    __tablename__ = "chat_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    session_id: Mapped[int] = mapped_column(
        ForeignKey("chat_sessions.id", ondelete="CASCADE"), index=True, nullable=False,
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False, default="")
    payload: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False,
    )

    session: Mapped["ChatSession"] = relationship(back_populates="messages")


class WaitlistEntry(Base):
    __tablename__ = "waitlist"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    email: Mapped[str] = mapped_column(String(320), unique=True, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )


class PartEmbedding(Base):
    __tablename__ = "part_embeddings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    part_key: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    source: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    embedding: Mapped[list[float]] = mapped_column(Vector(1536), nullable=False)
    # Full JSON payload stored so cache hits don't need to re-fetch from APIs
    raw_payload: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Timestamp of the last live API fetch — used for TTL-based cache expiry
    cached_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )


class PromoCode(Base):
    """Admin-curated redemption code. One row covers a single code string;
    a single batch generation creates N rows.

    The `code` value is stored as it was generated (uppercase + dashes in
    our format) so admins can read it back, but lookup uses LOWER(code)
    so users can paste it however they want."""
    __tablename__ = "promo_codes"

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid4,
    )
    code: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    tier: Mapped[str] = mapped_column(String(32), nullable=False)
    duration_days: Mapped[int] = mapped_column(Integer, nullable=False)
    max_redemptions: Mapped[int | None] = mapped_column(Integer, nullable=True)
    redemption_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0",
    )
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False,
    )
    created_by: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true",
    )

    redemptions: Mapped[list["CodeRedemption"]] = relationship(
        back_populates="code", cascade="all, delete-orphan",
    )


class CodeRedemption(Base):
    """One row per (code, user) — uniqueness enforced at DB level so we
    can't double-redeem even under a race. `access_expires_at` is
    materialized at redemption time (now + code.duration_days) so
    audit / per-user expiry doesn't depend on the code's current state."""
    __tablename__ = "code_redemptions"
    __table_args__ = (
        UniqueConstraint("code_id", "user_id", name="uq_code_redemptions_code_user"),
    )

    id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid4,
    )
    code_id: Mapped[UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("promo_codes.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    user_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    redeemed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False,
    )
    access_expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False,
    )

    code: Mapped["PromoCode"] = relationship(back_populates="redemptions")
    user: Mapped["User"] = relationship(back_populates="code_redemptions")


class PasswordResetToken(Base):
    """Single-use, short-TTL password reset token for local (password)
    accounts. We store only the SHA-256 of a high-entropy random token — the
    raw token lives only in the emailed link — so a DB leak can't be replayed.
    A high-entropy token is looked up by its hash, which is why SHA-256 (not
    per-call-salted argon2) is the right "hashed at rest" choice here. TTL and
    single-use are enforced by the reset route against expires_at / used_at.

    No relationship is declared on User; the FK's ON DELETE CASCADE handles
    cleanup when a user is removed."""
    __tablename__ = "password_reset_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False,
    )
    token_hash: Mapped[str] = mapped_column(
        String(64), unique=True, nullable=False, index=True,
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False,
    )
    used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False,
    )


class SavedBuild(Base):
    """A user's saved build snapshot: normalized BOM line items plus an
    optional schematic netlist. Independent of chat sessions (which persist
    their own copy) — this is the explicit "Save build" surface the Builder
    writes to. bom_items is a list of normalized dicts (see schemas/builds.py)
    so CSV export and reload don't depend on find_parts' internal shape."""
    __tablename__ = "saved_builds"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    public_id: Mapped[str] = mapped_column(
        String(22), unique=True, index=True, nullable=False, default=_new_public_id,
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False,
    )
    name: Mapped[str] = mapped_column(
        String(200), nullable=False, default="Untitled build",
    )
    bom_items: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    schematic: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    # Optional provenance: the chat session this build was snapshotted from.
    # Plain int (no FK) so deleting the session never cascades away the build.
    source_session_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False,
    )


class AdminAuditLog(Base):
    """Append-only record of admin mutations + table-viewer access. There is
    exactly one admin (the shared-password session), so there's no actor FK;
    we capture the source IP instead. target_id is a plain string with no FK
    so audit history survives deletion of the row it references."""
    __tablename__ = "admin_audit_log"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_utcnow, nullable=False, index=True,
    )
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    target_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    detail: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
