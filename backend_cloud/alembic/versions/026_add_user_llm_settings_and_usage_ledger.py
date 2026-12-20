"""add user llm settings tables and persistent usage ledger

Revision ID: 026
Revises: 025
Create Date: 2026-12-18 14:30:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "026"
down_revision: Union[str, Sequence[str], None] = "025"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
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

    op.create_table(
        "user_llm_slot_configs",
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
            comment="槽位配置主键 ID",
        ),
        sa.Column("user_id", sa.BigInteger(), nullable=False, comment="所属用户 ID"),
        sa.Column(
            "slot",
            sa.String(length=32),
            nullable=False,
            comment="模型槽位标识（text_primary / vision_observation）",
        ),
        sa.Column(
            "enabled",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
            comment="是否启用该槽位自定义配置",
        ),
        sa.Column(
            "provider_preset",
            sa.String(length=32),
            server_default=sa.text("'custom'"),
            nullable=False,
            comment="服务商预设标识",
        ),
        sa.Column(
            "base_url",
            sa.String(length=512),
            nullable=False,
            comment="OpenAI 兼容接口基础地址",
        ),
        sa.Column(
            "model",
            sa.String(length=128),
            nullable=False,
            comment="模型名称 ID",
        ),
        sa.Column(
            "encrypted_api_key",
            sa.Text(),
            nullable=False,
            comment="AES-256-GCM 加密后的自定义 API Key 密文",
        ),
        sa.Column(
            "masked_key",
            sa.String(length=64),
            nullable=False,
            comment="不可逆脱敏展示摘要",
        ),
        sa.Column(
            "key_fingerprint",
            sa.String(length=32),
            nullable=False,
            comment="密钥短 SHA-256 指纹摘要",
        ),
        sa.Column(
            "compat_send_thinking",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
            comment="是否发送 DeepSeek thinking 思考模式扩展字段",
        ),
        sa.Column(
            "compat_json_object",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
            comment="是否发送 response_format json_object 参数",
        ),
        sa.Column(
            "verification_status",
            sa.String(length=16),
            server_default=sa.text("'unverified'"),
            nullable=False,
            comment="最近连通性校验状态（unverified / verified / failed）",
        ),
        sa.Column(
            "last_verified_at",
            sa.DateTime(timezone=True),
            nullable=True,
            comment="最近一次连通性测试时间",
        ),
        sa.Column(
            "last_latency_ms",
            sa.Integer(),
            nullable=True,
            comment="最近一次连通性测试延迟（毫秒）",
        ),
        sa.Column(
            "last_error_code",
            sa.String(length=64),
            nullable=True,
            comment="最近一次探测或运行失败错误码",
        ),
        sa.Column(
            "last_error_message",
            sa.String(length=512),
            nullable=True,
            comment="最近一次探测或运行失败脱敏提示",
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
            name=op.f("fk_user_llm_slot_configs_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_user_llm_slot_configs")),
        sa.UniqueConstraint("user_id", "slot", name="uk_user_llm_slot_configs_user_slot"),
        comment="用户自定义 LLM 槽位密钥与兼容配置表",
    )
    op.create_index(
        "idx_user_llm_slot_configs_user_id",
        "user_llm_slot_configs",
        ["user_id"],
        unique=False,
    )

    op.create_table(
        "llm_usage_ledger",
        sa.Column(
            "id",
            sa.BigInteger(),
            autoincrement=True,
            nullable=False,
            comment="用量账本主键 ID",
        ),
        sa.Column("user_id", sa.BigInteger(), nullable=False, comment="所属用户 ID"),
        sa.Column("purpose", sa.String(length=48), nullable=False, comment="调用业务用途"),
        sa.Column(
            "slot",
            sa.String(length=32),
            nullable=False,
            comment="路由槽位标识（text_primary / vision_observation）",
        ),
        sa.Column(
            "credential_source",
            sa.String(length=16),
            nullable=False,
            comment="凭证来源（platform / byok）",
        ),
        sa.Column(
            "provider_name",
            sa.String(length=64),
            nullable=False,
            comment="实际执行的服务商标识",
        ),
        sa.Column(
            "model",
            sa.String(length=128),
            nullable=False,
            comment="实际响应或请求的模型名称",
        ),
        sa.Column(
            "trace_id",
            sa.String(length=64),
            nullable=True,
            comment="关联链路追踪 ID",
        ),
        sa.Column(
            "input_tokens",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
            comment="输入 Token 数",
        ),
        sa.Column(
            "output_tokens",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
            comment="输出 Token 数",
        ),
        sa.Column(
            "reasoning_tokens",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
            comment="思考推理 Token 数",
        ),
        sa.Column(
            "cache_hit_tokens",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
            comment="提示词缓存命中 Token 数",
        ),
        sa.Column(
            "cache_miss_tokens",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
            comment="提示词缓存未命中 Token 数",
        ),
        sa.Column(
            "total_tokens",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
            comment="总消耗 Token 数",
        ),
        sa.Column(
            "usage_reported",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
            comment="上游响应是否返回了精确 usage 字段",
        ),
        sa.Column(
            "estimated_cost_usd",
            sa.Numeric(precision=14, scale=8),
            server_default=sa.text("0"),
            nullable=False,
            comment="按公开参考费率估算的美元成本",
        ),
        sa.Column(
            "latency_ms",
            sa.Integer(),
            nullable=True,
            comment="本次模型调用耗时（毫秒）",
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
            comment="调用记录创建时间（UTC）",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_llm_usage_ledger_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_llm_usage_ledger")),
        comment="用户 LLM 调用持久化用量账本表",
    )
    op.create_index(
        "idx_llm_usage_ledger_user_created",
        "llm_usage_ledger",
        ["user_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "idx_llm_usage_ledger_user_source_created",
        "llm_usage_ledger",
        ["user_id", "credential_source", "created_at"],
        unique=False,
    )
    op.create_index(
        "idx_llm_usage_ledger_user_purpose_created",
        "llm_usage_ledger",
        ["user_id", "purpose", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("idx_llm_usage_ledger_user_purpose_created", table_name="llm_usage_ledger")
    op.drop_index("idx_llm_usage_ledger_user_source_created", table_name="llm_usage_ledger")
    op.drop_index("idx_llm_usage_ledger_user_created", table_name="llm_usage_ledger")
    op.drop_table("llm_usage_ledger")

    op.drop_index("idx_user_llm_slot_configs_user_id", table_name="user_llm_slot_configs")
    op.drop_table("user_llm_slot_configs")

    op.drop_table("user_llm_preferences")
