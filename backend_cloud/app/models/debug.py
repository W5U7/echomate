from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, DateTime, ForeignKey, Index, Integer, String, Text, desc, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.mutable import MutableDict, MutableList
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class PromptAssemblyReportRecord(Base):
    __tablename__ = "prompt_assembly_reports"
    __table_args__ = (
        Index("idx_prompt_assembly_reports_trace_id", "trace_id"),
        Index("idx_prompt_assembly_reports_user_id", "user_id"),
        Index("idx_prompt_assembly_reports_character_id", "character_id"),
        Index(
            "idx_prompt_assembly_reports_conv_created",
            "conversation_id",
            desc("created_at"),
            desc("id"),
        ),
        Index("idx_prompt_assembly_reports_created_at", "created_at"),
        {"comment": "AI 回复 prompt 组装审计报告表"},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True, comment="报告主键 ID")
    trace_id: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None, comment="链路追踪 ID")
    user_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        comment="用户 ID",
    )
    character_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("characters.id", ondelete="CASCADE"),
        nullable=False,
        comment="角色 ID",
    )
    conversation_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
        comment="会话 ID",
    )
    input_message_id: Mapped[int | None] = mapped_column(
        BigInteger,
        nullable=True,
        default=None,
        comment="本轮首个输入消息 ID",
    )
    model_name: Mapped[str | None] = mapped_column(String(128), nullable=True, default=None, comment="模型名称")
    total_input_tokens: Mapped[int] = mapped_column(Integer, nullable=False, default=0, comment="估算输入 token 数")
    total_output_tokens: Mapped[int | None] = mapped_column(
        Integer,
        nullable=True,
        default=None,
        comment="估算输出 token 数",
    )
    prompt_messages: Mapped[list[dict[str, object]]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="最终发送给 LLM 的聊天消息列表",
    )
    included_blocks: Mapped[list[dict[str, object]]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="实际注入的 prompt block 列表",
    )
    included_memory_ids: Mapped[list[dict[str, object]]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="实际注入的长期记忆 typed reference 列表",
    )
    included_lorebook_refs: Mapped[list[dict[str, object]]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="实际注入的 lorebook typed reference 列表",
    )
    recent_history_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, comment="注入的最近历史条数")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        comment="创建时间",
    )


class LLMRawOutput(Base):
    __tablename__ = "llm_raw_outputs"
    __table_args__ = (
        Index("idx_llm_raw_outputs_trace_id", "trace_id"),
        Index("idx_llm_raw_outputs_user_id", "user_id"),
        Index("idx_llm_raw_outputs_character_id", "character_id"),
        Index("idx_llm_raw_outputs_conversation_id", "conversation_id"),
        Index("idx_llm_raw_outputs_created_at", "created_at"),
        {"comment": "LLM 原始输出与结构化解析结果表"},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True, comment="原始输出主键 ID")
    trace_id: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None, comment="链路追踪 ID")
    user_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        comment="用户 ID",
    )
    character_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("characters.id", ondelete="CASCADE"),
        nullable=False,
        comment="角色 ID",
    )
    conversation_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
        comment="会话 ID",
    )
    raw_text: Mapped[str] = mapped_column(Text, nullable=False, comment="模型原始输出文本")
    parsed_json: Mapped[dict[str, object] | None] = mapped_column(
        MutableDict.as_mutable(JSONB),
        nullable=True,
        default=None,
        comment="解析出的结构化 JSON",
    )
    visible_text: Mapped[str] = mapped_column(Text, nullable=False, comment="最终用户可见文本")
    response_type: Mapped[str | None] = mapped_column(
        String(128),
        nullable=True,
        default=None,
        comment="LLM 响应对象类型",
    )
    response_metadata: Mapped[dict[str, object]] = mapped_column(
        MutableDict.as_mutable(JSONB),
        nullable=False,
        default=dict,
        comment="LLM 响应元数据",
    )
    additional_kwargs: Mapped[dict[str, object]] = mapped_column(
        MutableDict.as_mutable(JSONB),
        nullable=False,
        default=dict,
        comment="LLM 响应附加参数",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        comment="创建时间",
    )
