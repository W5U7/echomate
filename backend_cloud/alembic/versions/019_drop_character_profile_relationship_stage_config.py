"""drop unused character profile relationship stage config

Revision ID: 019
Revises: 018
Create Date: 2026-08-28 00:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "019"
down_revision: Union[str, Sequence[str], None] = "018"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_column("character_profiles", "relationship_stage_config")


def downgrade() -> None:
    op.add_column(
        "character_profiles",
        sa.Column(
            "relationship_stage_config",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
            comment="关系阶段配置",
        ),
    )
    op.alter_column("character_profiles", "relationship_stage_config", server_default=None)
