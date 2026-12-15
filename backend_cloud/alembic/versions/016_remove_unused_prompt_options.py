"""remove unused prompt options

Revision ID: 016
Revises: 015
Create Date: 2026-08-17 10:30:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "016"
down_revision: Union[str, Sequence[str], None] = "015"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_column("lorebook_entries", "insertion_position")
    op.execute(
        sa.text(
            "UPDATE character_profiles "
            "SET reply_strategy = jsonb_set("
            "reply_strategy, '{chunk_timing}', "
            "COALESCE(reply_strategy->'chunk_timing', '{}'::jsonb) - 'enabled'"
            ")"
        )
    )


def downgrade() -> None:
    op.add_column(
        "lorebook_entries",
        sa.Column(
            "insertion_position",
            sa.String(length=64),
            nullable=False,
            server_default=sa.text("'after_character_identity'"),
            comment="建议插入位置",
        ),
    )
    op.execute(
        sa.text(
            "UPDATE character_profiles "
            "SET reply_strategy = jsonb_set("
            "reply_strategy, '{chunk_timing,enabled}', 'true'::jsonb, true"
            ")"
        )
    )
