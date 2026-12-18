from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, Enum as SQLEnum, ForeignKey, Index, Integer, String, Text, UniqueConstraint, desc, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.mutable import MutableDict, MutableList
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.enums import MemoryRecordStatus


class UserProfileFact(Base):
    __tablename__ = "user_profile_facts"
    __table_args__ = (
        Index(
            "idx_user_profile_facts_user_char_status_rank",
            "user_id",
            "character_id",
            "status",
            desc("salience"),
            desc("updated_at"),
        ),
        Index("idx_user_profile_facts_character_id", "character_id"),
        UniqueConstraint("capture_key", name="uk_user_profile_facts_capture_key"),
        {"comment": "长期用户画像事实表"},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True, comment="用户画像事实主键 ID")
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
        comment="角色 ID，用户画像事实仅在该角色下生效",
    )
    fact_type: Mapped[str] = mapped_column(String(64), nullable=False, comment="事实类型")
    capture_key: Mapped[str] = mapped_column(String(128), nullable=False, comment="记忆捕获幂等键")
    content: Mapped[str] = mapped_column(Text, nullable=False, comment="事实内容")
    normalized_value: Mapped[str | None] = mapped_column(Text, nullable=True, default=None, comment="规范化后的事实值")
    source_message_ids: Mapped[list[int]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="来源消息 ID 列表",
    )
    confidence: Mapped[int] = mapped_column(Integer, nullable=False, default=60, comment="置信度，0-100")
    salience: Mapped[int] = mapped_column(Integer, nullable=False, default=50, comment="重要性，0-100")
    status: Mapped[MemoryRecordStatus] = mapped_column(
        SQLEnum(
            MemoryRecordStatus,
            name="memory_record_status_enum",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
            validate_strings=True,
        ),
        nullable=False,
        default=MemoryRecordStatus.CANDIDATE,
        server_default=text("'candidate'"),
        comment="事实状态",
    )
    embedding: Mapped[list[float] | None] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=True,
        default=None,
        comment="预留 embedding 向量",
    )
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="事实过期时间",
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


class RelationshipEvent(Base):
    __tablename__ = "relationship_events"
    __table_args__ = (
        Index(
            "idx_relationship_events_user_char_status_rank",
            "user_id",
            "character_id",
            "status",
            desc("salience"),
            desc("event_date"),
        ),
        Index("idx_relationship_events_character_id", "character_id"),
        Index("idx_relationship_events_conversation_id", "conversation_id"),
        UniqueConstraint("capture_key", name="uk_relationship_events_capture_key"),
        {"comment": "用户与角色长期关系事件表"},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True, comment="关系事件主键 ID")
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
    conversation_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("conversations.id", ondelete="SET NULL"),
        nullable=True,
        default=None,
        comment="来源会话 ID",
    )
    event_type: Mapped[str] = mapped_column(String(64), nullable=False, comment="关系事件类型")
    capture_key: Mapped[str] = mapped_column(String(128), nullable=False, comment="记忆捕获幂等键")
    content: Mapped[str] = mapped_column(Text, nullable=False, comment="关系事件内容")
    event_date: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        comment="事件发生时间",
    )
    source_message_ids: Mapped[list[int]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="来源消息 ID 列表",
    )
    title: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
        default=None,
        comment="共同经历标题",
    )
    confirmed: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
        comment="是否已由用户确认为共同经历",
    )
    confirmed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="用户确认时间",
    )
    impact_scope: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="影响范围（如场景/话题域）",
    )
    topic_tags: Mapped[list[str] | None] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=True,
        default=None,
        comment="共同经历话题标签列表",
    )
    confidence: Mapped[int] = mapped_column(Integer, nullable=False, default=60, comment="置信度，0-100")
    salience: Mapped[int] = mapped_column(Integer, nullable=False, default=50, comment="重要性，0-100")
    locked_by_user: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
        comment="是否已由用户人工编辑锁定，防止屏幕观察自动覆写",
    )
    merge_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default="1",
        comment="同日或同幂等键合并次数",
    )
    status: Mapped[MemoryRecordStatus] = mapped_column(
        SQLEnum(
            MemoryRecordStatus,
            name="memory_record_status_enum",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
            validate_strings=True,
        ),
        nullable=False,
        default=MemoryRecordStatus.CANDIDATE,
        server_default=text("'candidate'"),
        comment="事件状态",
    )
    embedding: Mapped[list[float] | None] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=True,
        default=None,
        comment="预留 embedding 向量",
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


class ConversationSummary(Base):
    __tablename__ = "conversation_summaries"
    __table_args__ = (
        UniqueConstraint("conversation_id", name="uk_conversation_summaries_conversation_id"),
        Index("idx_conversation_summaries_user_character", "user_id", "character_id"),
        Index("idx_conversation_summaries_character_id", "character_id"),
        {"comment": "当前会话滚动摘要表"},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True, comment="会话摘要主键 ID")
    conversation_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
        comment="会话 ID",
    )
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
    summary_text: Mapped[str] = mapped_column(Text, nullable=False, comment="当前会话摘要文本")
    summary_json: Mapped[dict[str, object]] = mapped_column(
        MutableDict.as_mutable(JSONB),
        nullable=False,
        comment="Structured conversation summary JSON",
    )
    open_threads: Mapped[list[dict[str, object]]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="当前会话未闭合话题列表",
    )
    last_message_id: Mapped[int | None] = mapped_column(
        BigInteger,
        nullable=True,
        default=None,
        comment="摘要覆盖到的最后消息 ID",
    )
    covered_message_ids: Mapped[list[int]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="摘要覆盖的消息 ID 列表",
    )
    token_estimate: Mapped[int] = mapped_column(Integer, nullable=False, default=0, comment="摘要估算 token 数")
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


class ExplicitNote(Base):
    __tablename__ = "explicit_notes"
    __table_args__ = (
        Index(
            "idx_explicit_notes_user_char_status_rank",
            "user_id",
            "character_id",
            "status",
            desc("updated_at"),
        ),
        Index("idx_explicit_notes_character_id", "character_id"),
        Index("idx_explicit_notes_conversation_id", "conversation_id"),
        UniqueConstraint("capture_key", name="uk_explicit_notes_capture_key"),
        {"comment": "用户显式要求记录的备忘表"},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True, comment="显式备忘主键 ID")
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
        comment="角色 ID，显式备忘仅在该角色下生效",
    )
    conversation_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("conversations.id", ondelete="SET NULL"),
        nullable=True,
        default=None,
        comment="来源会话 ID",
    )
    content: Mapped[str] = mapped_column(Text, nullable=False, comment="备忘内容")
    note_type: Mapped[str] = mapped_column(String(64), nullable=False, comment="备忘类型")
    capture_key: Mapped[str] = mapped_column(String(128), nullable=False, comment="记忆捕获幂等键")
    source_message_id: Mapped[int | None] = mapped_column(
        BigInteger,
        nullable=True,
        default=None,
        comment="来源消息 ID",
    )
    status: Mapped[MemoryRecordStatus] = mapped_column(
        SQLEnum(
            MemoryRecordStatus,
            name="memory_record_status_enum",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
            validate_strings=True,
        ),
        nullable=False,
        default=MemoryRecordStatus.CANDIDATE,
        server_default=text("'candidate'"),
        comment="备忘状态",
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
