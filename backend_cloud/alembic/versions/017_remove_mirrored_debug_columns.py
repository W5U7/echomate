"""remove mirrored debug columns

Revision ID: 017
Revises: 016
Create Date: 2026-08-17 11:30:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "017"
down_revision: Union[str, Sequence[str], None] = "016"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        sa.text(
            "UPDATE prompt_assembly_reports "
            "SET included_lorebook_refs = COALESCE(("
            "SELECT jsonb_agg(jsonb_build_object('entry_id', item.value::bigint) "
            "ORDER BY item.ordinality) "
            "FROM jsonb_array_elements_text(included_lorebook_ids) "
            "WITH ORDINALITY AS item(value, ordinality) "
            "WHERE item.value ~ '^[1-9][0-9]*$'"
            "), '[]'::jsonb) "
            "WHERE jsonb_typeof(included_lorebook_ids) = 'array' "
            "AND jsonb_array_length(included_lorebook_ids) > 0 "
            "AND (jsonb_typeof(included_lorebook_refs) <> 'array' "
            "OR jsonb_array_length(included_lorebook_refs) = 0)"
        )
    )

    for column_name in (
        "budget_json",
        "excluded_reasons",
        "included_lorebook_ids",
    ):
        op.drop_column("prompt_assembly_reports", column_name)

    for column_name in ("parse_status", "repair_used", "validation_errors"):
        op.drop_column("llm_raw_outputs", column_name)

    for column_name in (
        "request_id",
        "display_target",
        "companion_mode",
        "assistant_message_ids",
        "started_at",
    ):
        op.drop_column("live2d_proactive_tasks", column_name)

    for column_name in (
        "proactive_request_id",
        "proactive_trace_id",
        "proactive_source",
        "proactive_trigger_type",
        "proactive_display_target",
        "proactive_companion_mode",
    ):
        op.drop_column("screen_observation_debug_records", column_name)


def downgrade() -> None:
    op.add_column(
        "screen_observation_debug_records",
        sa.Column("proactive_request_id", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column("proactive_trace_id", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column("proactive_source", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column("proactive_trigger_type", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column("proactive_display_target", sa.String(length=32), nullable=True),
    )
    op.add_column(
        "screen_observation_debug_records",
        sa.Column("proactive_companion_mode", sa.Boolean(), nullable=True),
    )

    op.add_column(
        "live2d_proactive_tasks",
        sa.Column("request_id", sa.String(length=64), nullable=True),
    )
    op.execute(sa.text("UPDATE live2d_proactive_tasks SET request_id = task_id"))
    op.alter_column("live2d_proactive_tasks", "request_id", nullable=False)
    op.add_column(
        "live2d_proactive_tasks",
        sa.Column(
            "display_target",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'live2d'"),
        ),
    )
    op.add_column(
        "live2d_proactive_tasks",
        sa.Column(
            "companion_mode",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("true"),
        ),
    )
    op.add_column(
        "live2d_proactive_tasks",
        sa.Column(
            "assistant_message_ids",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column(
        "live2d_proactive_tasks",
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.execute(sa.text("UPDATE live2d_proactive_tasks SET started_at = created_at"))
    op.alter_column("live2d_proactive_tasks", "started_at", nullable=False)

    op.add_column(
        "llm_raw_outputs",
        sa.Column(
            "parse_status",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'structured'"),
        ),
    )
    op.add_column(
        "llm_raw_outputs",
        sa.Column(
            "repair_used",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.add_column(
        "llm_raw_outputs",
        sa.Column(
            "validation_errors",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )

    op.add_column(
        "prompt_assembly_reports",
        sa.Column(
            "budget_json",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "prompt_assembly_reports",
        sa.Column(
            "excluded_reasons",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        "prompt_assembly_reports",
        sa.Column(
            "included_lorebook_ids",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.execute(
        sa.text(
            "UPDATE prompt_assembly_reports "
            "SET included_lorebook_ids = COALESCE(("
            "SELECT jsonb_agg(item.value->'entry_id' ORDER BY item.ordinality) "
            "FROM jsonb_array_elements(included_lorebook_refs) "
            "WITH ORDINALITY AS item(value, ordinality) "
            "WHERE jsonb_typeof(item.value->'entry_id') = 'number'"
            "), '[]'::jsonb)"
        )
    )
