"""add skip audit columns to live2d_proactive_tasks

Revision ID: 021
Revises: 020
Create Date: 2026-12-16 00:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "021"
down_revision: Union[str, Sequence[str], None] = "020"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "live2d_proactive_tasks",
        sa.Column(
            "skip_reason",
            sa.String(length=64),
            nullable=True,
            comment="Skip reason when suppressed",
        ),
    )
    op.add_column(
        "live2d_proactive_tasks",
        sa.Column(
            "skip_similarity",
            sa.Float(),
            nullable=True,
            comment="Reply guard similarity score when suppressed",
        ),
    )
    op.add_column(
        "live2d_proactive_tasks",
        sa.Column(
            "skip_matched_merge_history_id",
            sa.BigInteger(),
            nullable=True,
            comment="Matched merge history ID when suppressed",
        ),
    )


def downgrade() -> None:
    op.drop_column("live2d_proactive_tasks", "skip_matched_merge_history_id")
    op.drop_column("live2d_proactive_tasks", "skip_similarity")
    op.drop_column("live2d_proactive_tasks", "skip_reason")
