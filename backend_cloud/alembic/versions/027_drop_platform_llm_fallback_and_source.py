"""drop platform llm fallback preferences table and credential_source column

Revision ID: 027
Revises: 026
Create Date: 2026-12-19 23:20:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "027"
down_revision: Union[str, Sequence[str], None] = "026"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_index("idx_llm_usage_ledger_user_source_created", table_name="llm_usage_ledger")
    op.drop_column("llm_usage_ledger", "credential_source")
    op.drop_table("user_llm_preferences")


def downgrade() -> None:
    op.create_table(
        "user_llm_preferences",
        sa.Column("user_id", sa.BigInteger(), nullable=False, comment="所属用户 ID"),
        sa.Column(
            "fallback_to_platform_enabled",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
            comment="自定义密钥不可用时是否自动回退至平台默认配置",
        ),
        sa.Column(
            "platform_monthly_token_limit",
            sa.BigInteger(),
            nullable=True,
            comment="用户平台默认额度月度 Token 上限（为空表示不设限）",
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
            ["user_id"],
            ["users.id"],
            name=op.f("fk_user_llm_preferences_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_user_llm_preferences")),
        comment="用户自定义模型路由与平台配额偏好表",
    )
    op.add_column(
        "llm_usage_ledger",
        sa.Column(
            "credential_source",
            sa.String(length=16),
            server_default=sa.text("'byok'"),
            nullable=False,
            comment="凭证来源（platform / byok）",
        ),
    )
    op.alter_column("llm_usage_ledger", "credential_source", server_default=None)
    op.create_index(
        "idx_llm_usage_ledger_user_source_created",
        "llm_usage_ledger",
        ["user_id", "credential_source", "created_at"],
        unique=False,
    )
