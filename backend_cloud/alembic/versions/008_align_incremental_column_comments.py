"""align comments for columns introduced by incremental migrations

Revision ID: 008
Revises: 007
Create Date: 2026-08-12 00:00:00.000000
"""

from typing import Sequence, Union

from alembic import op


revision: str = "008"
down_revision: Union[str, Sequence[str], None] = "007"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


COLUMN_COMMENTS = (
    ("character_profiles", "memory_paused", "是否暂停长期记忆捕获"),
    ("live2d_proactive_tasks", "payload_version", "Execution payload contract version"),
    ("live2d_proactive_tasks", "execution_payload", "Durable proactive generation input"),
    ("live2d_proactive_tasks", "attempt_count", "Claimed execution attempt count"),
    ("live2d_proactive_tasks", "max_attempts", "Maximum execution attempts"),
    ("live2d_proactive_tasks", "next_retry_at", "Earliest time the task may be claimed again"),
    ("live2d_proactive_tasks", "last_attempt_at", "Most recent claim time"),
    ("live2d_proactive_tasks", "lease_owner", "Worker holding the current lease"),
    ("live2d_proactive_tasks", "lease_token", "Current fencing token"),
    ("live2d_proactive_tasks", "lease_expires_at", "Current lease expiration time"),
    ("relationship_events", "title", "共同经历标题"),
    ("relationship_events", "confirmed", "是否已由用户确认为共同经历"),
    ("relationship_events", "confirmed_at", "用户确认时间"),
    ("relationship_events", "impact_scope", "影响范围（如场景/话题域）"),
    ("relationship_events", "topic_tags", "共同经历话题标签列表"),
)


def upgrade() -> None:
    for table_name, column_name, comment in COLUMN_COMMENTS:
        op.alter_column(table_name, column_name, comment=comment)


def downgrade() -> None:
    for table_name, column_name, _comment in reversed(COLUMN_COMMENTS):
        op.alter_column(table_name, column_name, comment=None)
