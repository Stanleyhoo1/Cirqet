"""add cache fields to part embeddings

Revision ID: 0003
Revises: 0002
Create Date: 2026-04-13

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: Union[str, None] = "0002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("part_embeddings", sa.Column("raw_payload", sa.Text(), nullable=True))
    op.add_column(
        "part_embeddings",
        sa.Column("cached_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("part_embeddings", "cached_at")
    op.drop_column("part_embeddings", "raw_payload")
