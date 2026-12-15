"""add screen observation capture session and analysis claim

Revision ID: 010
Revises: 009
Create Date: 2026-08-13 00:30:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "010"
down_revision: Union[str, Sequence[str], None] = "009"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "screen_observation_debug_records",
        sa.Column(
            "capture_session_id",
            sa.String(length=64),
            nullable=True,
            comment="桌宠本次运行期间的连续捕获会话 ID",
        ),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column(
            "analysis_token",
            sa.String(length=64),
            nullable=True,
            comment="当前视觉分析执行权 fencing token",
        ),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column(
            "analysis_expires_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="当前视觉分析执行权过期时间",
        ),
    )
    op.execute(
        sa.text(
            "UPDATE screen_observation_debug_records "
            "SET status = 'failed', should_comment = false, "
            "error_code = 'SCREEN_OBSERVATION_ANALYSIS_LEASE_MIGRATED', "
            "error_message = 'In-flight analysis was recovered during lease migration' "
            "WHERE status = 'analyzing'"
        )
    )
    op.create_check_constraint(
        op.f("ck_screen_observation_debug_records_ck_screen_observation_debug_analysis_lease"),
        "screen_observation_debug_records",
        "(status = 'analyzing' AND analysis_token IS NOT NULL AND analysis_expires_at IS NOT NULL) "
        "OR (status <> 'analyzing' AND analysis_token IS NULL AND analysis_expires_at IS NULL)",
    )
    op.create_index(
        "idx_screen_observation_debug_session_status_order",
        "screen_observation_debug_records",
        ["user_id", "character_id", "capture_session_id", "status", "id"],
        unique=False,
    )
    op.create_index(
        "uq_screen_observation_debug_active_session",
        "screen_observation_debug_records",
        ["user_id", "character_id", "capture_session_id"],
        unique=True,
        postgresql_where=sa.text("capture_session_id IS NOT NULL AND status = 'analyzing'"),
    )


def downgrade() -> None:
    op.drop_index(
        "uq_screen_observation_debug_active_session",
        table_name="screen_observation_debug_records",
    )
    op.drop_index(
        "idx_screen_observation_debug_session_status_order",
        table_name="screen_observation_debug_records",
    )
    op.drop_constraint(
        op.f("ck_screen_observation_debug_records_ck_screen_observation_debug_analysis_lease"),
        "screen_observation_debug_records",
        type_="check",
    )
    op.drop_column("screen_observation_debug_records", "analysis_expires_at")
    op.drop_column("screen_observation_debug_records", "analysis_token")
    op.drop_column("screen_observation_debug_records", "capture_session_id")
