"""remove unused character profile opening message

Revision ID: 013
Revises: 012
Create Date: 2026-08-15 00:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "013"
down_revision: Union[str, Sequence[str], None] = "012"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_column("character_profiles", "opening_message")


def downgrade() -> None:
    op.add_column(
        "character_profiles",
        sa.Column(
            "opening_message",
            sa.Text(),
            nullable=True,
            comment="角色开场白",
        ),
    )
