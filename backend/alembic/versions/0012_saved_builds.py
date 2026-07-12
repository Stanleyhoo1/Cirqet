"""saved builds

Revision ID: 0012
Revises: 0011
Create Date: 2026-07-12

Per-user saved build snapshots: normalized BOM line items + optional schematic
netlist. Independent of chat sessions.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0012"
down_revision: Union[str, None] = "0011"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "saved_builds",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "name",
            sa.String(length=200),
            nullable=False,
            server_default="Untitled build",
        ),
        sa.Column(
            "bom_items",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("schematic", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("source_session_id", sa.Integer(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index(op.f("ix_saved_builds_id"), "saved_builds", ["id"], unique=False)
    op.create_index(op.f("ix_saved_builds_user_id"), "saved_builds", ["user_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_saved_builds_user_id"), table_name="saved_builds")
    op.drop_index(op.f("ix_saved_builds_id"), table_name="saved_builds")
    op.drop_table("saved_builds")
