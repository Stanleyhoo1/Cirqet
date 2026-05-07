"""add banned_at to users

Revision ID: 0007
Revises: 0006
Create Date: 2026-05-07

A null value means the account is active; a timestamp means the user was
banned at that moment. Stored as a timestamp rather than a bool so we get
the audit trail for free — when investigating a complaint we can see when
the ban was issued, and partial-index queries like "banned in the last 7
days" stay cheap.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: Union[str, None] = "0006"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("banned_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("users", "banned_at")
