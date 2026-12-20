from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, desc, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.mutable import MutableDict
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class CharacterMemory(Base):
    __tablename__ = "character_memories"
    __table_args__ = (
        Index(
            "idx_character_memories_user_char_rank",
            "user_id",
            "character_id",
            desc("pinned"),
            desc("salience"),
            desc("updated_at"),
        ),
        Index("idx_character_memories_character_id", "character_id"),
        Index("idx_character_memories_conversation_id", "conversation_id"),
        UniqueConstraint("capture_key", name="uk_character_memories_capture_key"),
        {"comment": "统一角色长期记忆表（profile / event / note）"},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True, comment="长期记忆主键 ID")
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
    category: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="profile",
        server_default=text("'profile'"),
        comment="记忆分类：profile（用户画像）、event（共同经历/屏幕纪要）、note（备忘）",
    )
    content: Mapped[str] = mapped_column(Text, nullable=False, comment="记忆内容")
    capture_key: Mapped[str | None] = mapped_column(
        String(128),
        nullable=True,
        default=None,
        comment="自动抽取幂等键（手动新增时可为空）",
    )
    pinned: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
        comment="是否由用户置顶（优先召回与展示）",
    )
    locked_by_user: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
        comment="用户编辑后锁定，防止自动屏幕纪要覆写",
    )
    salience: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=60,
        server_default=text("60"),
        comment="重要性评分，0-100",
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
