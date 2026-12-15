"""drop deprecated emotion_score column from character_profiles

Revision ID: 005
Revises: 004
Create Date: 2026-08-07 00:00:00.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "005"
down_revision: Union[str, Sequence[str], None] = "004"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_column("character_profiles", "emotion_score")


def downgrade() -> None:
    op.add_column(
        "character_profiles",
        sa.Column(
            "emotion_score",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
    )
