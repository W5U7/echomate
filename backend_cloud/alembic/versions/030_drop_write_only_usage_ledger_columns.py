"""drop write-only columns and redundant purpose index on llm_usage_ledger

Revision ID: 030
Revises: 029
Create Date: 2026-12-20 22:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "030"
down_revision: Union[str, Sequence[str], None] = "029"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_index("idx_llm_usage_ledger_user_purpose_created", table_name="llm_usage_ledger")
    op.drop_column("llm_usage_ledger", "usage_reported")
    op.drop_column("llm_usage_ledger", "cache_hit_tokens")
    op.drop_column("llm_usage_ledger", "reasoning_tokens")
    op.drop_column("llm_usage_ledger", "output_tokens")
    op.drop_column("llm_usage_ledger", "input_tokens")
    op.drop_column("llm_usage_ledger", "model")
    op.drop_column("llm_usage_ledger", "purpose")


def downgrade() -> None:
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "purpose",
            sa.String(length=48),
            server_default=sa.text("'character_runtime'"),
            nullable=False,
            comment="调用业务用途",
        ),
    )
    op.alter_column("llm_usage_ledger", "purpose", server_default=None)
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "model",
            sa.String(length=128),
            server_default=sa.text("'unknown'"),
            nullable=False,
            comment="实际响应或请求的模型名称",
        ),
    )
    op.alter_column("llm_usage_ledger", "model", server_default=None)
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "input_tokens",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
            comment="输入 Token 数",
        ),
    )
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "output_tokens",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
            comment="输出 Token 数",
        ),
    )
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "reasoning_tokens",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
            comment="思考推理 Token 数",
        ),
    )
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "cache_hit_tokens",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
            comment="提示词缓存命中 Token 数",
        ),
    )
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "usage_reported",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
            comment="上游响应是否返回了精确 usage 字段",
        ),
    )
    op.create_index(
        "idx_llm_usage_ledger_user_purpose_created",
        "llm_usage_ledger",
        ["user_id", "purpose", "created_at"],
    )
