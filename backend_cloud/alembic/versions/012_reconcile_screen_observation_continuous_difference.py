"""reconcile screen observation continuous difference schema

Revision ID: 012
Revises: 011
Create Date: 2026-08-15 13:30:00.000000

Some databases were stamped at revision 011 from an earlier form of that
migration.  Those databases have a shorter exact fingerprint column and do
not have the two fields that identify the comparison/provider references.
The checked-in 011 migration already describes the complete target schema,
so this revision is deliberately forward-only reconciliation: it is a no-op
for a database created by the current 011 and repairs the earlier 011 shape.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "012"
down_revision: Union[str, Sequence[str], None] = "011"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


_TABLE = "screen_observation_debug_records"


def upgrade() -> None:
    # PostgreSQL's IF NOT EXISTS makes this safe for both historical 011
    # databases and fresh databases built from the complete current 011.
    op.execute(
        sa.text(
            f"ALTER TABLE {_TABLE} "
            "ADD COLUMN IF NOT EXISTS comparison_anchor_observation_id VARCHAR(64)"
        )
    )
    op.execute(
        sa.text(
            f"COMMENT ON COLUMN {_TABLE}.comparison_anchor_observation_id IS "
            "'本次 anchor_* 指标基于的旧锚点 observation_id'"
        )
    )
    op.execute(
        sa.text(
            f"ALTER TABLE {_TABLE} "
            "ADD COLUMN IF NOT EXISTS provider_reference_observation_id VARCHAR(64)"
        )
    )
    op.execute(
        sa.text(
            f"COMMENT ON COLUMN {_TABLE}.provider_reference_observation_id IS "
            "'本次视觉模型实际使用的图片或摘要参考 observation_id'"
        )
    )
    op.alter_column(
        _TABLE,
        "exact_fingerprint",
        existing_type=sa.String(length=96),
        type_=sa.String(length=128),
        existing_nullable=True,
    )
    op.execute(
        sa.text(
            f"COMMENT ON COLUMN {_TABLE}.change_summary IS "
            "'相对 provider reference 的可观察变化摘要'"
        )
    )


def downgrade() -> None:
    # Current revision 011 already owns these columns and VARCHAR(128).  A
    # destructive downgrade here would produce a schema that no longer
    # matches 011 and could truncate fingerprints, so reconciliation stays.
    pass
