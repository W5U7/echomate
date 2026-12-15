"""drop deprecated emotion_delta column from relationship_events

Revision ID: 006
Revises: 005
Create Date: 2026-08-10 00:00:00.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "006"
down_revision: Union[str, Sequence[str], None] = "005"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_column("relationship_events", "emotion_delta")


def downgrade() -> None:
    op.add_column(
        "relationship_events",
        sa.Column(
            "emotion_delta",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
    )
