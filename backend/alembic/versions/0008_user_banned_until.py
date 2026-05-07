"""add banned_until to users

Revision ID: 0008
Revises: 0007
Create Date: 2026-05-07

Companion to banned_at. Together they encode:
  banned_at NULL                                   → not banned
  banned_at NOT NULL AND banned_until NULL         → permanent ban
  banned_at NOT NULL AND banned_until > now()      → temporary ban
The auth dependency clears both columns once banned_until passes.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: Union[str, None] = "0007"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("banned_until", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("users", "banned_until")
