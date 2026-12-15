"""simplify live2d proactive state

Revision ID: 015
Revises: 014
Create Date: 2026-08-16 23:20:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "015"
down_revision: Union[str, Sequence[str], None] = "014"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        sa.text(
            "DELETE FROM live2d_proactive_tasks "
            "WHERE status IN ('ready', 'consumed', 'cancelled')"
        )
    )
    op.add_column(
        "live2d_proactive_tasks",
        sa.Column("request_id", sa.String(length=64), nullable=True, comment="Proactive request ID"),
    )
    op.execute(
        sa.text(
            "UPDATE live2d_proactive_tasks "
            "SET request_id = COALESCE(final_request_id, initial_request_id, task_id)"
        )
    )
    op.alter_column("live2d_proactive_tasks", "request_id", nullable=False)
    for column_name in (
        "task_metadata",
        "final_event_id",
        "preflight_event_id",
        "final_request_id",
        "initial_request_id",
        "cancelled_at",
    ):
        op.drop_column("live2d_proactive_tasks", column_name)
    op.execute(sa.text("DROP TABLE IF EXISTS live2d_proactive_events"))


def downgrade() -> None:
    # 001 no longer creates live2d_proactive_events. upgrade() only drops leftovers
    # from older databases; recreating the table here would block downgrade to base.
    op.add_column("live2d_proactive_tasks", sa.Column("initial_request_id", sa.String(length=64), nullable=True))
    op.add_column("live2d_proactive_tasks", sa.Column("final_request_id", sa.String(length=64), nullable=True))
    op.add_column("live2d_proactive_tasks", sa.Column("preflight_event_id", sa.BigInteger(), nullable=True))
    op.add_column("live2d_proactive_tasks", sa.Column("final_event_id", sa.BigInteger(), nullable=True))
    op.add_column(
        "live2d_proactive_tasks",
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "live2d_proactive_tasks",
        sa.Column(
            "task_metadata",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.execute(
        sa.text(
            "UPDATE live2d_proactive_tasks "
            "SET initial_request_id = request_id, final_request_id = request_id"
        )
    )
    op.alter_column("live2d_proactive_tasks", "task_metadata", server_default=None)
    op.drop_column("live2d_proactive_tasks", "request_id")
