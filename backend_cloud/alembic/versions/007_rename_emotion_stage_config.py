"""rename emotion stage config to relationship stage config

Revision ID: 007
Revises: 006
Create Date: 2026-08-12 00:00:00.000000
"""

from typing import Sequence, Union

from alembic import op


revision: str = "007"
down_revision: Union[str, Sequence[str], None] = "006"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column(
        "character_profiles",
        "emotion_stage_config",
        new_column_name="relationship_stage_config",
        comment="关系阶段配置",
    )


def downgrade() -> None:
    op.alter_column(
        "character_profiles",
        "relationship_stage_config",
        new_column_name="emotion_stage_config",
        comment="情感阶段配置",
    )
