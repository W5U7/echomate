"""add durable proactive worker fields

Revision ID: 002
Revises: 001
Create Date: 2026-07-18 00:02:00.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "002"
down_revision: Union[str, Sequence[str], None] = "001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    columns = (
        sa.Column("payload_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column(
            "execution_payload",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=True,
        ),
        sa.Column("attempt_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("max_attempts", sa.Integer(), server_default="3", nullable=False),
        sa.Column("next_retry_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lease_owner", sa.String(length=128), nullable=True),
        sa.Column("lease_token", sa.String(length=64), nullable=True),
        sa.Column("lease_expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    for column in columns:
        op.add_column("live2d_proactive_tasks", column)

    op.create_index(
        "idx_live2d_proactive_tasks_claim_due",
        "live2d_proactive_tasks",
        ["status", "next_retry_at", "id"],
        unique=False,
    )
    op.create_index(
        "idx_live2d_proactive_tasks_expired_lease",
        "live2d_proactive_tasks",
        ["status", "lease_expires_at"],
        unique=False,
    )
    op.create_index(
        "idx_live2d_proactive_tasks_owner_status",
        "live2d_proactive_tasks",
        ["user_id", "character_id", "status"],
        unique=False,
    )
    op.execute(
        sa.text(
            "UPDATE live2d_proactive_tasks SET status = 'failed', "
            "last_error_type = 'MissingExecutionPayload', "
            "last_error_message = 'Task predates durable proactive execution payload', "
            "failed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP "
            "WHERE status IN ('queued', 'processing') AND execution_payload IS NULL"
        )
    )


def downgrade() -> None:
    for index_name in (
        "idx_live2d_proactive_tasks_owner_status",
        "idx_live2d_proactive_tasks_expired_lease",
        "idx_live2d_proactive_tasks_claim_due",
    ):
        op.drop_index(index_name, table_name="live2d_proactive_tasks")
    for column_name in (
        "lease_expires_at",
        "lease_token",
        "lease_owner",
        "last_attempt_at",
        "next_retry_at",
        "max_attempts",
        "attempt_count",
        "execution_payload",
        "payload_version",
    ):
        op.drop_column("live2d_proactive_tasks", column_name)
