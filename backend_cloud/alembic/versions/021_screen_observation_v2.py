"""screen observation v2: VLM-First fields, policy state, and user memory lock

Revision ID: 021
Revises: 020
Create Date: 2026-12-16 00:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "021"
down_revision: Union[str, Sequence[str], None] = "020"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "character_profiles",
        sa.Column(
            "proactive_policy_state",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
            comment="桌宠主动策略状态（AIMD退避/话题亲和度/每日预算）",
        ),
    )

    op.add_column(
        "relationship_events",
        sa.Column(
            "locked_by_user",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
            comment="是否已由用户人工编辑锁定，防止屏幕观察自动覆写",
        ),
    )
    op.add_column(
        "relationship_events",
        sa.Column(
            "merge_count",
            sa.Integer(),
            server_default="1",
            nullable=False,
            comment="同日或同幂等键合并次数",
        ),
    )

    op.drop_index(
        "uq_screen_observation_debug_active_session",
        table_name="screen_observation_debug_records",
    )
    op.drop_constraint(
        "ck_screen_observation_debug_analysis_lease",
        "screen_observation_debug_records",
        type_="check",
    )
    op.alter_column(
        "screen_observation_debug_records",
        "file_url",
        existing_type=sa.String(length=512),
        server_default=sa.text("''"),
        existing_nullable=False,
        existing_comment="截图访问路径",
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column("app_name", sa.String(length=120), nullable=True, comment="截图所属应用名称"),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column(
            "action",
            sa.String(length=24),
            nullable=True,
            comment="VLM-First 决策动作 silent/react_only/bubble_comment",
        ),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column("visual_evidence", sa.Text(), nullable=True, comment="支撑本次评论的关键视觉证据"),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column(
            "max_block_changed_ratio",
            sa.Float(),
            nullable=True,
            comment="端侧 8x6 网格最大局部突变比例",
        ),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column(
            "local_suppressed_count",
            sa.Integer(),
            server_default="0",
            nullable=False,
            comment="本次上传前客户端本地拦截的连续静默次数",
        ),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column("compact_text", sa.String(length=64), nullable=True, comment="紧凑模式桌宠气泡文案"),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column("topic_tag", sa.String(length=64), nullable=True, comment="本次屏幕观察主题标签"),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column("app_category", sa.String(length=64), nullable=True, comment="本次屏幕观察应用类别"),
    )
    op.create_check_constraint(
        "ck_screen_observation_debug_action",
        "screen_observation_debug_records",
        "action IS NULL OR action IN ('silent', 'react_only', 'bubble_comment')",
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_screen_observation_debug_action",
        "screen_observation_debug_records",
        type_="check",
    )
    op.drop_column("screen_observation_debug_records", "app_category")
    op.drop_column("screen_observation_debug_records", "topic_tag")
    op.drop_column("screen_observation_debug_records", "compact_text")
    op.drop_column("screen_observation_debug_records", "local_suppressed_count")
    op.drop_column("screen_observation_debug_records", "max_block_changed_ratio")
    op.drop_column("screen_observation_debug_records", "visual_evidence")
    op.drop_column("screen_observation_debug_records", "action")
    op.drop_column("screen_observation_debug_records", "app_name")
    op.alter_column(
        "screen_observation_debug_records",
        "file_url",
        existing_type=sa.String(length=512),
        server_default=None,
        existing_nullable=False,
    )
    op.create_check_constraint(
        "ck_screen_observation_debug_analysis_lease",
        "screen_observation_debug_records",
        "(status = 'analyzing' AND analysis_token IS NOT NULL AND analysis_expires_at IS NOT NULL) "
        "OR (status <> 'analyzing' AND analysis_token IS NULL AND analysis_expires_at IS NULL)",
    )
    op.create_index(
        "uq_screen_observation_debug_active_session",
        "screen_observation_debug_records",
        ["user_id", "character_id", "capture_session_id"],
        unique=True,
        postgresql_where=sa.text("capture_session_id IS NOT NULL AND status = 'analyzing'"),
    )

    op.drop_column("relationship_events", "merge_count")
    op.drop_column("relationship_events", "locked_by_user")
    op.drop_column("character_profiles", "proactive_policy_state")
