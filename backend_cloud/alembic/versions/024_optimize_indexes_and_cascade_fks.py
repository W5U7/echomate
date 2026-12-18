"""optimize composite/partial indexes, drop shadowed/dead indexes, and index cascade character_id FKs

Revision ID: 024
Revises: 023
Create Date: 2026-12-18 00:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "024"
down_revision: Union[str, Sequence[str], None] = "023"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. conversations: drop shadowed user_id and low-cardinality channel indexes
    op.drop_index("idx_conversations_user_id", table_name="conversations")
    op.drop_index("idx_conversations_channel", table_name="conversations")

    # 2. messages: upgrade conversation pagination index and add partial index for recent user messages
    op.drop_index("idx_messages_conversation_id", table_name="messages")
    op.create_index(
        "idx_messages_conversation_id_id",
        "messages",
        ["conversation_id", sa.text("id DESC")],
    )
    op.create_index(
        "idx_messages_conv_user_recent",
        "messages",
        ["conversation_id", sa.text("created_at DESC"), sa.text("id DESC")],
        postgresql_where=sa.text("sender_type = 'user'"),
    )

    # 3. merge_history: drop shadowed/broad indexes and add partial index for uncompressed completed turns
    op.drop_index("idx_merge_history_conversation_id", table_name="merge_history")
    op.drop_index("idx_merge_history_compressed_at", table_name="merge_history")
    op.create_index(
        "idx_merge_history_uncompressed_turn",
        "merge_history",
        ["conversation_id", sa.text("turn_index DESC")],
        postgresql_where=sa.text("status = 'completed' AND compressed_at IS NULL"),
    )

    # 4. message_dead_letters: add cascade FK character_id index
    op.create_index(
        "idx_message_dead_letters_character_id",
        "message_dead_letters",
        ["character_id"],
    )

    # 5. user_sessions: drop dead refresh_jti index and add session cleanup indexes
    op.drop_index("idx_user_sessions_refresh_jti", table_name="user_sessions")
    op.create_index("idx_user_sessions_expires_at", "user_sessions", ["expires_at"])
    op.create_index(
        "idx_user_sessions_revoked_at",
        "user_sessions",
        ["revoked_at"],
        postgresql_where=sa.text("revoked_at IS NOT NULL"),
    )

    # 6. memory tables: upgrade ranking indexes, drop shadowed/unused indexes, add cascade FK character_id indexes
    op.drop_index("idx_user_profile_facts_user_status", table_name="user_profile_facts")
    op.drop_index("idx_user_profile_facts_fact_type_status", table_name="user_profile_facts")
    op.drop_index("idx_user_profile_facts_user_character_status", table_name="user_profile_facts")
    op.create_index(
        "idx_user_profile_facts_user_char_status_rank",
        "user_profile_facts",
        ["user_id", "character_id", "status", sa.text("salience DESC"), sa.text("updated_at DESC")],
    )
    op.create_index(
        "idx_user_profile_facts_character_id",
        "user_profile_facts",
        ["character_id"],
    )

    op.drop_index("idx_relationship_events_event_date", table_name="relationship_events")
    op.drop_index("idx_relationship_events_user_character_status", table_name="relationship_events")
    op.create_index(
        "idx_relationship_events_user_char_status_rank",
        "relationship_events",
        ["user_id", "character_id", "status", sa.text("salience DESC"), sa.text("event_date DESC")],
    )
    op.create_index(
        "idx_relationship_events_character_id",
        "relationship_events",
        ["character_id"],
    )

    op.create_index(
        "idx_conversation_summaries_character_id",
        "conversation_summaries",
        ["character_id"],
    )

    op.drop_index("idx_explicit_notes_user_character_status", table_name="explicit_notes")
    op.create_index(
        "idx_explicit_notes_user_char_status_rank",
        "explicit_notes",
        ["user_id", "character_id", "status", sa.text("updated_at DESC")],
    )
    op.create_index(
        "idx_explicit_notes_character_id",
        "explicit_notes",
        ["character_id"],
    )

    # 7. diagnostic tables: upgrade conversation ordering & add cascade FK character_id indexes
    op.drop_index("idx_prompt_assembly_reports_conversation_id", table_name="prompt_assembly_reports")
    op.create_index(
        "idx_prompt_assembly_reports_conv_created",
        "prompt_assembly_reports",
        ["conversation_id", sa.text("created_at DESC"), sa.text("id DESC")],
    )
    op.create_index(
        "idx_prompt_assembly_reports_character_id",
        "prompt_assembly_reports",
        ["character_id"],
    )
    op.create_index(
        "idx_llm_raw_outputs_character_id",
        "llm_raw_outputs",
        ["character_id"],
    )

    # 8. live2d_proactive_tasks: replace 8 bloated/redundant indexes with targeted partial indexes
    for old_index in (
        "idx_live2d_proactive_tasks_user_id",
        "idx_live2d_proactive_tasks_candidate_id",
        "idx_live2d_proactive_tasks_status",
        "idx_live2d_proactive_tasks_trace_id",
        "idx_live2d_proactive_tasks_observation_id",
        "idx_live2d_proactive_tasks_updated_at",
        "idx_live2d_proactive_tasks_claim_due",
        "idx_live2d_proactive_tasks_expired_lease",
    ):
        op.drop_index(old_index, table_name="live2d_proactive_tasks")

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

    # 9. screen_observation_debug_records: drop legacy V1 5-col & shadowed indexes, align pagination & uniqueness
    op.drop_index("idx_screen_observation_debug_user_id", table_name="screen_observation_debug_records")
    op.drop_index(
        "idx_screen_observation_debug_session_status_order",
        table_name="screen_observation_debug_records",
    )
    op.drop_index(
        "idx_screen_observation_debug_observation_id",
        table_name="screen_observation_debug_records",
    )
    op.create_index(
        "uq_screen_observation_debug_observation_id",
        "screen_observation_debug_records",
        ["observation_id"],
        unique=True,
    )
    op.create_index(
        "idx_screen_observation_debug_owner_id",
        "screen_observation_debug_records",
        ["user_id", "character_id", sa.text("id DESC")],
    )


def downgrade() -> None:
    # 9. screen_observation_debug_records
    op.drop_index("idx_screen_observation_debug_owner_id", table_name="screen_observation_debug_records")
    op.drop_index(
        "uq_screen_observation_debug_observation_id",
        table_name="screen_observation_debug_records",
    )
    op.create_index(
        "idx_screen_observation_debug_observation_id",
        "screen_observation_debug_records",
        ["observation_id"],
    )
    op.create_index(
        "idx_screen_observation_debug_session_status_order",
        "screen_observation_debug_records",
        ["user_id", "character_id", "capture_session_id", "status", "id"],
    )
    op.create_index(
        "idx_screen_observation_debug_user_id",
        "screen_observation_debug_records",
        ["user_id"],
    )

    # 8. live2d_proactive_tasks
    for new_index in (
        "idx_live2d_proactive_tasks_terminal_created",
        "idx_live2d_proactive_tasks_processing_lease",
        "idx_live2d_proactive_tasks_claim_queued",
        "idx_live2d_proactive_tasks_owner_recent",
    ):
        op.drop_index(new_index, table_name="live2d_proactive_tasks")

    op.create_index(
        "idx_live2d_proactive_tasks_expired_lease",
        "live2d_proactive_tasks",
        ["status", "lease_expires_at"],
    )
    op.create_index(
        "idx_live2d_proactive_tasks_claim_due",
        "live2d_proactive_tasks",
        ["status", "next_retry_at", "id"],
    )
    op.create_index("idx_live2d_proactive_tasks_updated_at", "live2d_proactive_tasks", ["updated_at"])
    op.create_index(
        "idx_live2d_proactive_tasks_observation_id",
        "live2d_proactive_tasks",
        ["observation_id"],
    )
    op.create_index("idx_live2d_proactive_tasks_trace_id", "live2d_proactive_tasks", ["trace_id"])
    op.create_index("idx_live2d_proactive_tasks_status", "live2d_proactive_tasks", ["status"])
    op.create_index(
        "idx_live2d_proactive_tasks_candidate_id",
        "live2d_proactive_tasks",
        ["candidate_id"],
    )
    op.create_index("idx_live2d_proactive_tasks_user_id", "live2d_proactive_tasks", ["user_id"])

    # 7. diagnostic tables
    op.drop_index("idx_llm_raw_outputs_character_id", table_name="llm_raw_outputs")
    op.drop_index("idx_prompt_assembly_reports_character_id", table_name="prompt_assembly_reports")
    op.drop_index("idx_prompt_assembly_reports_conv_created", table_name="prompt_assembly_reports")
    op.create_index(
        "idx_prompt_assembly_reports_conversation_id",
        "prompt_assembly_reports",
        ["conversation_id"],
    )

    # 6. memory tables
    op.drop_index("idx_explicit_notes_character_id", table_name="explicit_notes")
    op.drop_index("idx_explicit_notes_user_char_status_rank", table_name="explicit_notes")
    op.create_index(
        "idx_explicit_notes_user_character_status",
        "explicit_notes",
        ["user_id", "character_id", "status"],
    )

    op.drop_index("idx_conversation_summaries_character_id", table_name="conversation_summaries")

    op.drop_index("idx_relationship_events_character_id", table_name="relationship_events")
    op.drop_index("idx_relationship_events_user_char_status_rank", table_name="relationship_events")
    op.create_index(
        "idx_relationship_events_user_character_status",
        "relationship_events",
        ["user_id", "character_id", "status"],
    )
    op.create_index("idx_relationship_events_event_date", "relationship_events", ["event_date"])

    op.drop_index("idx_user_profile_facts_character_id", table_name="user_profile_facts")
    op.drop_index("idx_user_profile_facts_user_char_status_rank", table_name="user_profile_facts")
    op.create_index(
        "idx_user_profile_facts_user_character_status",
        "user_profile_facts",
        ["user_id", "character_id", "status"],
    )
    op.create_index(
        "idx_user_profile_facts_fact_type_status",
        "user_profile_facts",
        ["fact_type", "status"],
    )
    op.create_index(
        "idx_user_profile_facts_user_status",
        "user_profile_facts",
        ["user_id", "status"],
    )

    # 5. user_sessions
    op.drop_index("idx_user_sessions_revoked_at", table_name="user_sessions")
    op.drop_index("idx_user_sessions_expires_at", table_name="user_sessions")
    op.create_index("idx_user_sessions_refresh_jti", "user_sessions", ["refresh_jti"])

    # 4. message_dead_letters
    op.drop_index("idx_message_dead_letters_character_id", table_name="message_dead_letters")

    # 3. merge_history
    op.drop_index("idx_merge_history_uncompressed_turn", table_name="merge_history")
    op.create_index("idx_merge_history_compressed_at", "merge_history", ["compressed_at"])
    op.create_index("idx_merge_history_conversation_id", "merge_history", ["conversation_id"])

    # 2. messages
    op.drop_index("idx_messages_conv_user_recent", table_name="messages")
    op.drop_index("idx_messages_conversation_id_id", table_name="messages")
    op.create_index("idx_messages_conversation_id", "messages", ["conversation_id"])

    # 1. conversations
    op.create_index("idx_conversations_channel", "conversations", ["channel"])
    op.create_index("idx_conversations_user_id", "conversations", ["user_id"])
