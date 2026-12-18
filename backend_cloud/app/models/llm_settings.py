from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class UserLLMPreference(Base):
    __tablename__ = "user_llm_preferences"
    __table_args__ = {"comment": "用户自定义模型路由与平台配额偏好表"}

    user_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
        comment="所属用户 ID",
    )
    fallback_to_platform_enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
        comment="自定义密钥不可用时是否自动回退至平台默认配置",
    )
    platform_monthly_token_limit: Mapped[int | None] = mapped_column(
        BigInteger,
        nullable=True,
        default=None,
        comment="用户平台默认额度月度 Token 上限（为空表示不设限）",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        comment="创建时间",
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        onupdate=func.now(),
        comment="更新时间",
    )


class UserLLMSlotConfig(Base):
    __tablename__ = "user_llm_slot_configs"
    __table_args__ = (
        UniqueConstraint("user_id", "slot", name="uk_user_llm_slot_configs_user_slot"),
        Index("idx_user_llm_slot_configs_user_id", "user_id"),
        {"comment": "用户自定义 LLM 槽位密钥与兼容配置表"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger,
        primary_key=True,
        autoincrement=True,
        comment="槽位配置主键 ID",
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        comment="所属用户 ID",
    )
    slot: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        comment="模型槽位标识（text_primary / vision_observation）",
    )
    enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
        comment="是否启用该槽位自定义配置",
    )
    provider_preset: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="custom",
        server_default=text("'custom'"),
        comment="服务商预设标识",
    )
    base_url: Mapped[str] = mapped_column(
        String(512),
        nullable=False,
        comment="OpenAI 兼容接口基础地址",
    )
    model: Mapped[str] = mapped_column(
        String(128),
        nullable=False,
        comment="模型名称 ID",
    )
    encrypted_api_key: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        comment="AES-256-GCM 加密后的自定义 API Key 密文",
    )
    masked_key: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        comment="不可逆脱敏展示摘要",
    )
    key_fingerprint: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        comment="密钥短 SHA-256 指纹摘要",
    )
    compat_send_thinking: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
        comment="是否发送 DeepSeek thinking 思考模式扩展字段",
    )
    compat_json_object: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
        comment="是否发送 response_format json_object 参数",
    )
    verification_status: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default="unverified",
        server_default=text("'unverified'"),
        comment="最近连通性校验状态（unverified / verified / failed）",
    )
    last_verified_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="最近一次连通性测试时间",
    )
    last_latency_ms: Mapped[int | None] = mapped_column(
        Integer,
        nullable=True,
        default=None,
        comment="最近一次连通性测试延迟（毫秒）",
    )
    last_error_code: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="最近一次探测或运行失败错误码",
    )
    last_error_message: Mapped[str | None] = mapped_column(
        String(512),
        nullable=True,
        default=None,
        comment="最近一次探测或运行失败脱敏提示",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        comment="创建时间",
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        onupdate=func.now(),
        comment="更新时间",
    )


class LLMUsageLedger(Base):
    __tablename__ = "llm_usage_ledger"
    __table_args__ = (
        Index("idx_llm_usage_ledger_user_created", "user_id", "created_at"),
        Index("idx_llm_usage_ledger_user_source_created", "user_id", "credential_source", "created_at"),
        Index("idx_llm_usage_ledger_user_purpose_created", "user_id", "purpose", "created_at"),
        {"comment": "用户 LLM 调用持久化用量账本表"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger,
        primary_key=True,
        autoincrement=True,
        comment="用量账本主键 ID",
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        comment="所属用户 ID",
    )
    purpose: Mapped[str] = mapped_column(
        String(48),
        nullable=False,
        comment="调用业务用途",
    )
    slot: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        comment="路由槽位标识（text_primary / vision_observation）",
    )
    credential_source: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        comment="凭证来源（platform / byok）",
    )
    provider_name: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        comment="实际执行的服务商标识",
    )
    model: Mapped[str] = mapped_column(
        String(128),
        nullable=False,
        comment="实际响应或请求的模型名称",
    )
    trace_id: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="关联链路追踪 ID",
    )
    input_tokens: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
        comment="输入 Token 数",
    )
    output_tokens: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
        comment="输出 Token 数",
    )
    reasoning_tokens: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
        comment="思考推理 Token 数",
    )
    cache_hit_tokens: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
        comment="提示词缓存命中 Token 数",
    )
    cache_miss_tokens: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
        comment="提示词缓存未命中 Token 数",
    )
    total_tokens: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
        comment="总消耗 Token 数",
    )
    usage_reported: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
        comment="上游响应是否返回了精确 usage 字段",
    )
    estimated_cost_usd: Mapped[Decimal] = mapped_column(
        Numeric(14, 8),
        nullable=False,
        default=Decimal("0"),
        server_default=text("0"),
        comment="按公开参考费率估算的美元成本",
    )
    latency_ms: Mapped[int | None] = mapped_column(
        Integer,
        nullable=True,
        default=None,
        comment="本次模型调用耗时（毫秒）",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        comment="调用记录创建时间（UTC）",
    )
