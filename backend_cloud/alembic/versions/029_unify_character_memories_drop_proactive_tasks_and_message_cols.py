"""unify character_memories, drop live2d_proactive_tasks and unused message columns

Revision ID: 029
Revises: 028
Create Date: 2026-12-20 01:30:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "029"
down_revision: Union[str, Sequence[str], None] = "028"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. Drop persistent live2d_proactive_tasks queue table (ARCH-02)
    op.drop_table("live2d_proactive_tasks")

    # 2. Drop unused message_group_type and turn_sequence columns on messages (DB-04)
    op.drop_column("messages", "turn_sequence")
    op.drop_column("messages", "message_group_type")

    # 3. Create unified character_memories table (ARCH-04)
    op.create_table(
        "character_memories",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False, comment="长期记忆主键 ID"),
        sa.Column("user_id", sa.BigInteger(), nullable=False, comment="用户 ID"),
        sa.Column("character_id", sa.BigInteger(), nullable=False, comment="角色 ID"),
        sa.Column("conversation_id", sa.BigInteger(), nullable=True, comment="来源会话 ID"),
        sa.Column(
            "category",
            sa.String(length=32),
            server_default=sa.text("'profile'"),
            nullable=False,
            comment="记忆分类：profile（用户画像）、event（共同经历/屏幕纪要）、note（备忘）",
        ),
        sa.Column("content", sa.Text(), nullable=False, comment="记忆内容"),
        sa.Column(
            "capture_key",
            sa.String(length=128),
            nullable=True,
            comment="自动抽取幂等键（手动新增时可为空）",
        ),
        sa.Column(
            "pinned",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
            comment="是否由用户置顶（优先召回与展示）",
        ),
        sa.Column(
            "locked_by_user",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
            comment="用户编辑后锁定，防止自动屏幕纪要覆写",
        ),
        sa.Column(
            "salience",
            sa.Integer(),
            server_default=sa.text("60"),
            nullable=False,
            comment="重要性评分，0-100",
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
            comment="创建时间",
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
            comment="更新时间",
        ),
        sa.ForeignKeyConstraint(
            ["character_id"],
            ["characters.id"],
            name=op.f("fk_character_memories_character_id_characters"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["conversation_id"],
            ["conversations.id"],
            name=op.f("fk_character_memories_conversation_id_conversations"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_character_memories_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_character_memories")),
        sa.UniqueConstraint("capture_key", name="uk_character_memories_capture_key"),
        comment="统一角色长期记忆表（profile / event / note）",
    )
    op.create_index(
        "idx_character_memories_user_char_rank",
        "character_memories",
        ["user_id", "character_id", sa.text("pinned DESC"), sa.text("salience DESC"), sa.text("updated_at DESC")],
    )
    op.create_index("idx_character_memories_character_id", "character_memories", ["character_id"])
    op.create_index("idx_character_memories_conversation_id", "character_memories", ["conversation_id"])

    # 4. Migrate active records from the 3 legacy memory tables into character_memories
    op.execute(
        """
        INSERT INTO character_memories (
            user_id, character_id, conversation_id, category, content,
            capture_key, pinned, locked_by_user, salience, created_at, updated_at
        )
        SELECT
            user_id, character_id, NULL, 'profile', content,
            capture_key, false, false, salience, created_at, updated_at
        FROM user_profile_facts
        WHERE status = 'active'
        ON CONFLICT (capture_key) DO NOTHING
        """
    )
    op.execute(
        """
        INSERT INTO character_memories (
            user_id, character_id, conversation_id, category, content,
            capture_key, pinned, locked_by_user, salience, created_at, updated_at
        )
        SELECT
            user_id, character_id, conversation_id, 'event', content,
            capture_key, false, locked_by_user, salience, created_at, updated_at
        FROM relationship_events
        WHERE status = 'active'
        ON CONFLICT (capture_key) DO NOTHING
        """
    )
    op.execute(
        """
        INSERT INTO character_memories (
            user_id, character_id, conversation_id, category, content,
            capture_key, pinned, locked_by_user, salience, created_at, updated_at
        )
        SELECT
            user_id, character_id, conversation_id, 'note', content,
            capture_key, false, false, 70, created_at, updated_at
        FROM explicit_notes
        WHERE status = 'active'
        ON CONFLICT (capture_key) DO NOTHING
        """
    )

    # 5. Drop the 3 redundant memory tables and 4-state status enum (conversation_summaries stays independent)
    op.drop_table("user_profile_facts")
    op.drop_table("relationship_events")
    op.drop_table("explicit_notes")
    op.execute("DROP TYPE IF EXISTS memory_record_status_enum")

    # 6. Update lorebook_entries.trigger_type column comment (DB-07)
    op.alter_column(
        "lorebook_entries",
        "trigger_type",
        comment="触发类型：keyword、regex、always",
    )


def downgrade() -> None:
    op.alter_column(
        "lorebook_entries",
        "trigger_type",
        comment="触发类型：keyword、regex、semantic、always",
    )

    memory_status_enum = postgresql.ENUM(
        "candidate",
        "active",
        "archived",
        "contradicted",
        name="memory_record_status_enum",
        create_type=False,
    )
    op.execute(
        """
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'memory_record_status_enum') THEN
                CREATE TYPE memory_record_status_enum AS ENUM ('candidate', 'active', 'archived', 'contradicted');
            END IF;
        END$$;
        """
    )

    op.create_table(
        "user_profile_facts",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("character_id", sa.BigInteger(), nullable=False),
        sa.Column("fact_type", sa.String(length=64), nullable=False),
        sa.Column("capture_key", sa.String(length=128), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("normalized_value", sa.Text(), nullable=True),
        sa.Column("source_message_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("confidence", sa.Integer(), nullable=False),
        sa.Column("salience", sa.Integer(), nullable=False),
        sa.Column("status", memory_status_enum, server_default=sa.text("'candidate'"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["character_id"], ["characters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("capture_key", name="uk_user_profile_facts_capture_key"),
    )
    op.create_index("idx_user_profile_facts_character_id", "user_profile_facts", ["character_id"])
    op.create_index(
        "idx_user_profile_facts_user_char_status_rank",
        "user_profile_facts",
        ["user_id", "character_id", "status", sa.text("salience DESC"), sa.text("updated_at DESC")],
    )

    op.create_table(
        "relationship_events",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("character_id", sa.BigInteger(), nullable=False),
        sa.Column("conversation_id", sa.BigInteger(), nullable=True),
        sa.Column("event_type", sa.String(length=64), nullable=False),
        sa.Column("capture_key", sa.String(length=128), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("event_date", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("source_message_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=True),
        sa.Column("confirmed", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("impact_scope", sa.String(length=64), nullable=True),
        sa.Column("topic_tags", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("confidence", sa.Integer(), nullable=False),
        sa.Column("salience", sa.Integer(), nullable=False),
        sa.Column("locked_by_user", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("merge_count", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("status", memory_status_enum, server_default=sa.text("'candidate'"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["character_id"], ["characters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("capture_key", name="uk_relationship_events_capture_key"),
    )
    op.create_index("idx_relationship_events_character_id", "relationship_events", ["character_id"])
    op.create_index("idx_relationship_events_conversation_id", "relationship_events", ["conversation_id"])
    op.create_index(
        "idx_relationship_events_user_char_status_rank",
        "relationship_events",
        ["user_id", "character_id", "status", sa.text("salience DESC"), sa.text("event_date DESC")],
    )

    op.create_table(
        "explicit_notes",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("character_id", sa.BigInteger(), nullable=False),
        sa.Column("conversation_id", sa.BigInteger(), nullable=True),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("note_type", sa.String(length=64), nullable=False),
        sa.Column("capture_key", sa.String(length=128), nullable=False),
        sa.Column("source_message_id", sa.BigInteger(), nullable=True),
        sa.Column("status", memory_status_enum, server_default=sa.text("'candidate'"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["character_id"], ["characters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("capture_key", name="uk_explicit_notes_capture_key"),
    )
    op.create_index("idx_explicit_notes_character_id", "explicit_notes", ["character_id"])
    op.create_index("idx_explicit_notes_conversation_id", "explicit_notes", ["conversation_id"])
    op.create_index(
        "idx_explicit_notes_user_char_status_rank",
        "explicit_notes",
        ["user_id", "character_id", "status", sa.text("updated_at DESC")],
    )

    op.drop_table("character_memories")

    op.add_column("messages", sa.Column("turn_sequence", sa.Integer(), nullable=True))
    op.add_column(
        "messages",
        sa.Column("message_group_type", sa.String(length=32), server_default=sa.text("'default'"), nullable=False),
    )

    op.create_table(
        "live2d_proactive_tasks",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("task_id", sa.String(length=64), nullable=False),
        sa.Column("candidate_id", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("character_id", sa.BigInteger(), nullable=False),
        sa.Column("conversation_id", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("source", sa.String(length=64), nullable=False),
        sa.Column("trigger_type", sa.String(length=64), nullable=False),
        sa.Column("observation_id", sa.String(length=128), nullable=True),
        sa.Column("trace_id", sa.String(length=64), nullable=True),
        sa.Column("merge_history_id", sa.BigInteger(), nullable=True),
        sa.Column("last_error_type", sa.String(length=128), nullable=True),
        sa.Column("last_error_message", sa.Text(), nullable=True),
        sa.Column("skip_reason", sa.String(length=64), nullable=True),
        sa.Column("skip_similarity", sa.Float(), nullable=True),
        sa.Column("skip_matched_merge_history_id", sa.BigInteger(), nullable=True),
        sa.Column("execution_payload", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("attempt_count", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("max_attempts", sa.Integer(), server_default=sa.text("3"), nullable=False),
        sa.Column("next_retry_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lease_owner", sa.String(length=128), nullable=True),
        sa.Column("lease_token", sa.String(length=64), nullable=True),
        sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("processing_started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("failed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["character_id"], ["characters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("task_id", name="uq_live2d_proactive_tasks_task_id"),
        sa.UniqueConstraint("user_id", "character_id", "candidate_id", name="uq_live2d_proactive_tasks_candidate"),
    )
    op.create_index("idx_live2d_proactive_tasks_character_id", "live2d_proactive_tasks", ["character_id"])
    op.create_index("idx_live2d_proactive_tasks_conversation_id", "live2d_proactive_tasks", ["conversation_id"])
    op.create_index("idx_live2d_proactive_tasks_owner_status", "live2d_proactive_tasks", ["user_id", "character_id", "status"])
    op.create_index(
        "idx_live2d_proactive_tasks_owner_recent",
        "live2d_proactive_tasks",
        ["user_id", "character_id", sa.text("created_at DESC"), sa.text("id DESC")],
        postgresql_where=sa.text("status <> 'failed'"),
    )
    op.create_index(
        "idx_live2d_proactive_tasks_claim_queued",
        "live2d_proactive_tasks",
        [sa.text("next_retry_at ASC NULLS FIRST"), sa.text("id ASC")],
        postgresql_where=sa.text("status = 'queued'"),
    )
    op.create_index(
        "idx_live2d_proactive_tasks_processing_lease",
        "live2d_proactive_tasks",
        ["lease_expires_at"],
        postgresql_where=sa.text("status = 'processing'"),
    )
    op.create_index(
        "idx_live2d_proactive_tasks_terminal_created",
        "live2d_proactive_tasks",
        ["created_at"],
        postgresql_where=sa.text("status IN ('completed', 'failed', 'skipped')"),
    )
