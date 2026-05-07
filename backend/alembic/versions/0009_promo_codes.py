"""promo codes + redemptions + user tier columns

Revision ID: 0009
Revises: 0008
Create Date: 2026-05-08

Adds three things at once because they're functionally one feature:
  - promo_codes: admin-curated batches of redemption codes
  - code_redemptions: per-user redemption records (one per code+user)
  - users.{current_tier, tier_expires_at, tier_source}: the user's
    current entitlement, sourced from a redeemed code or (later) a paid
    subscription. Default 'free' so existing rows are well-formed.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0009"
down_revision: Union[str, None] = "0008"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # ----- users tier columns ------------------------------------------------
    op.add_column(
        "users",
        sa.Column(
            "current_tier",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'free'"),
        ),
    )
    op.add_column(
        "users",
        sa.Column("tier_expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("tier_source", sa.String(length=32), nullable=True),
    )

    # ----- promo_codes -------------------------------------------------------
    op.create_table(
        "promo_codes",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("uuid_generate_v4()"),
        ),
        sa.Column("code", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("tier", sa.String(length=32), nullable=False),
        sa.Column("duration_days", sa.Integer(), nullable=False),
        sa.Column("max_redemptions", sa.Integer(), nullable=True),
        sa.Column(
            "redemption_count",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("created_by", sa.Text(), nullable=True),
        sa.Column(
            "is_active",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("true"),
        ),
        sa.UniqueConstraint("code", name="uq_promo_codes_code"),
    )
    # Lookup-by-code is the redemption hot path. Case-insensitivity is
    # handled in code (LOWER(code) = LOWER($1)); a functional index on
    # LOWER(code) keeps that lookup cheap.
    op.execute(
        "CREATE INDEX ix_promo_codes_code_lower ON promo_codes (LOWER(code))"
    )

    # ----- code_redemptions --------------------------------------------------
    op.create_table(
        "code_redemptions",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("uuid_generate_v4()"),
        ),
        sa.Column(
            "code_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("promo_codes.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "redeemed_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("access_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("code_id", "user_id", name="uq_code_redemptions_code_user"),
    )
    op.create_index(
        "ix_code_redemptions_code_id", "code_redemptions", ["code_id"], unique=False,
    )
    op.create_index(
        "ix_code_redemptions_user_id", "code_redemptions", ["user_id"], unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_code_redemptions_user_id", table_name="code_redemptions")
    op.drop_index("ix_code_redemptions_code_id", table_name="code_redemptions")
    op.drop_table("code_redemptions")

    op.execute("DROP INDEX IF EXISTS ix_promo_codes_code_lower")
    op.drop_table("promo_codes")

    op.drop_column("users", "tier_source")
    op.drop_column("users", "tier_expires_at")
    op.drop_column("users", "current_tier")
