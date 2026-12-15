"""add screen observation server comment decision

Revision ID: 009
Revises: 008
Create Date: 2026-08-13 00:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "009"
down_revision: Union[str, Sequence[str], None] = "008"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "screen_observation_debug_records",
        sa.Column(
            "should_comment",
            sa.Boolean(),
            nullable=True,
            comment="服务端是否允许基于本次观察继续生成主动评论",
        ),
    )


def downgrade() -> None:
    op.drop_column("screen_observation_debug_records", "should_comment")
