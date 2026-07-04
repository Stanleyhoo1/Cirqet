"""add schematic netlist cache to chat_sessions

Revision ID: 0010
Revises: 0009
Create Date: 2026-06-23

Stores the generated schematic netlist (nodes/nets/warnings/validation_errors)
for a build session so it survives reloads and navigation. NULL until the user
first generates one; regenerating overwrites it.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0010"
down_revision: Union[str, None] = "0009"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "chat_sessions",
        sa.Column("schematic", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("chat_sessions", "schematic")
