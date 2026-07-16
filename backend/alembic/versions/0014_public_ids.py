"""public ids for chat sessions and saved builds

Revision ID: 0014
Revises: 0013
Create Date: 2026-07-16

Adds an opaque, unguessable `public_id` (22-char urlsafe base64, 128 bits)
to chat_sessions and saved_builds. The frontend puts this in URLs instead
of the integer PK. Existing rows are backfilled row-by-row so every id is
independently random.
"""
import secrets
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: Union[str, None] = "0013"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TABLES = ("chat_sessions", "saved_builds")


def upgrade() -> None:
    conn = op.get_bind()
    for table in _TABLES:
        op.add_column(table, sa.Column("public_id", sa.String(length=22), nullable=True))
        rows = conn.execute(sa.text(f"SELECT id FROM {table}")).fetchall()  # noqa: S608 — table name from fixed tuple
        for (row_id,) in rows:
            conn.execute(
                sa.text(f"UPDATE {table} SET public_id = :pid WHERE id = :rid"),  # noqa: S608
                {"pid": secrets.token_urlsafe(16), "rid": row_id},
            )
        op.alter_column(table, "public_id", nullable=False)
        op.create_index(f"ix_{table}_public_id", table, ["public_id"], unique=True)


def downgrade() -> None:
    for table in _TABLES:
        op.drop_index(f"ix_{table}_public_id", table_name=table)
        op.drop_column(table, "public_id")
