"""add marketing_opt_in to users

Revision ID: 0006
Revises: 0005
Create Date: 2026-05-07

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0006"
down_revision: Union[str, None] = "0005"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Defaulting existing rows to FALSE matches the GDPR / CAN-SPAM expectation
    # that consent is explicit. Server-side default is also kept on the column
    # so OAuth-created rows (which never see the signup form) start opted-out.
    op.add_column(
        "users",
        sa.Column(
            "marketing_opt_in",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "marketing_opt_in")
