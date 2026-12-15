"""add confirmable shared-experience fields to relationship_events

Revision ID: 003
Revises: 002
Create Date: 2026-08-07 00:00:00.000000
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision: str = "003"
down_revision: Union[str, Sequence[str], None] = "002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    columns = (
        sa.Column("title", sa.String(length=255), nullable=True),
        sa.Column(
            "confirmed",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("impact_scope", sa.String(length=64), nullable=True),
        sa.Column(
            "topic_tags",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=True,
        ),
    )
    for column in columns:
        op.add_column("relationship_events", column)


def downgrade() -> None:
    for column_name in (
        "topic_tags",
        "impact_scope",
        "confirmed_at",
        "confirmed",
        "title",
    ):
        op.drop_column("relationship_events", column_name)
