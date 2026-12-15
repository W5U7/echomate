"""drop unused character profile memory pause switch

Revision ID: 020
Revises: 019
Create Date: 2026-09-02 00:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "020"
down_revision: Union[str, Sequence[str], None] = "019"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_column("character_profiles", "memory_paused")


def downgrade() -> None:
    op.add_column(
        "character_profiles",
        sa.Column(
            "memory_paused",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
            comment="是否暂停长期记忆捕获",
        ),
    )
