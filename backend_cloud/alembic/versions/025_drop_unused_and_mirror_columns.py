"""drop unused legacy columns and redundant mirror columns

Revision ID: 025
Revises: 024
Create Date: 2026-12-18 12:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "025"
down_revision: Union[str, Sequence[str], None] = "024"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_column("conversations", "context_compressed_at")

    op.drop_column("merge_history", "source_assistant_message_ids")
    op.drop_column("merge_history", "assistant_chunks")

    op.drop_column("message_dead_letters", "handled_at")

    op.drop_column("user_profile_facts", "embedding")
    op.drop_column("user_profile_facts", "expires_at")

    op.drop_column("relationship_events", "embedding")

    op.drop_column("conversation_summaries", "open_threads")
    op.drop_column("conversation_summaries", "last_message_id")

    op.drop_column("live2d_proactive_tasks", "payload_version")
    op.drop_column("live2d_proactive_tasks", "last_attempt_at")

    op.drop_column("screen_observation_debug_records", "suggested_topic")
    op.drop_column("screen_observation_debug_records", "should_comment")
    op.drop_column("screen_observation_debug_records", "perceptual_fingerprint")
    op.drop_column("screen_observation_debug_records", "change_summary")


def downgrade() -> None:
    op.add_column(
        "screen_observation_debug_records",
        sa.Column(
            "change_summary",
            sa.Text(),
            nullable=True,
            comment="相对 provider reference 的可观察变化摘要",
        ),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column(
            "perceptual_fingerprint",
            sa.String(length=96),
            nullable=True,
            comment="版本化 dHash256 感知指纹",
        ),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column(
            "should_comment",
            sa.Boolean(),
            nullable=True,
            comment="服务端是否允许基于本次观察继续生成主动评论",
        ),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column(
            "suggested_topic",
            sa.Text(),
            nullable=True,
            comment="桌宠主动互动的可选话题方向",
        ),
    )

    op.add_column(
        "live2d_proactive_tasks",
        sa.Column(
            "last_attempt_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="Most recent claim time",
        ),
    )
    op.add_column(
        "live2d_proactive_tasks",
        sa.Column(
            "payload_version",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("1"),
            comment="Execution payload contract version",
        ),
    )

    op.add_column(
        "conversation_summaries",
        sa.Column(
            "last_message_id",
            sa.BigInteger(),
            nullable=True,
            comment="摘要覆盖到的最后消息 ID",
        ),
    )
    op.add_column(
        "conversation_summaries",
        sa.Column(
            "open_threads",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
            comment="当前会话未闭合话题列表",
        ),
    )
    op.alter_column("conversation_summaries", "open_threads", server_default=None)

    op.add_column(
        "relationship_events",
        sa.Column(
            "embedding",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=True,
            comment="预留 embedding 向量",
        ),
    )

    op.add_column(
        "user_profile_facts",
        sa.Column(
            "expires_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="事实过期时间",
        ),
    )
    op.add_column(
        "user_profile_facts",
        sa.Column(
            "embedding",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=True,
            comment="预留 embedding 向量",
        ),
    )

    op.add_column(
        "message_dead_letters",
        sa.Column(
            "handled_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="处理完成时间",
        ),
    )

    op.add_column(
        "merge_history",
        sa.Column(
            "assistant_chunks",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
            comment="助手回复分片列表",
        ),
    )
    op.alter_column("merge_history", "assistant_chunks", server_default=None)
    op.add_column(
        "merge_history",
        sa.Column(
            "source_assistant_message_ids",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
            comment="生成的助手消息 ID 列表",
        ),
    )
    op.alter_column("merge_history", "source_assistant_message_ids", server_default=None)

    op.add_column(
        "conversations",
        sa.Column(
            "context_compressed_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="最近一次上下文压缩时间",
        ),
    )
