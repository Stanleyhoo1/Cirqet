"""enable pgvector and add part embeddings

Revision ID: 0002
Revises: 0001
Create Date: 2026-03-20

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import Vector

revision: str = "0002"
down_revision: Union[str, None] = "0001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector;")

    op.create_table(
        "part_embeddings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("part_key", sa.String(length=255), nullable=False),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("embedding", Vector(1536), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.PrimaryKeyConstraint("id"),
    )

    op.create_index(op.f("ix_part_embeddings_id"), "part_embeddings", ["id"], unique=False)
    op.create_index(
        op.f("ix_part_embeddings_part_key"),
        "part_embeddings",
        ["part_key"],
        unique=True,
    )
    op.create_index(
        op.f("ix_part_embeddings_source"),
        "part_embeddings",
        ["source"],
        unique=False,
    )
    op.execute(
        "CREATE INDEX ix_part_embeddings_embedding_cosine ON part_embeddings "
        "USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_part_embeddings_embedding_cosine;")
    op.drop_index(op.f("ix_part_embeddings_source"), table_name="part_embeddings")
    op.drop_index(op.f("ix_part_embeddings_part_key"), table_name="part_embeddings")
    op.drop_index(op.f("ix_part_embeddings_id"), table_name="part_embeddings")
    op.drop_table("part_embeddings")
