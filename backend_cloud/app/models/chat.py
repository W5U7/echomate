from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, Enum as SQLEnum, ForeignKey, Index, Integer, String, Text, UniqueConstraint, desc, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.mutable import MutableList
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.enums import ConversationChannel, MessageSenderType


class Conversation(Base):
    __tablename__ = "conversations"
    __table_args__ = (
        UniqueConstraint("user_id", "character_id", "channel", name="uk_user_char_channel"),
        CheckConstraint("channel in ('chat', 'live2d')", name="ck_conversations_channel"),
        Index("idx_conversations_character_id", "character_id"),
        {"comment": "用户与角色的一对一会话表"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger,
        primary_key=True,
        autoincrement=True,
        comment="会话主键 ID",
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
    last_message_content: Mapped[str | None] = mapped_column(Text, nullable=True, default=None, comment="最后一条消息内容")
    channel: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default=ConversationChannel.CHAT.value,
        server_default=ConversationChannel.CHAT.value,
        comment="Conversation channel",
    )
    last_message_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="最后一条消息时间",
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

    user: Mapped["User"] = relationship(back_populates="conversations")
    character: Mapped["Character"] = relationship(back_populates="conversations")
    messages: Mapped[list["Message"]] = relationship(
        back_populates="conversation",
        cascade="all, delete-orphan",
    )
    merge_histories: Mapped[list["MergeHistory"]] = relationship(
        back_populates="conversation",
        cascade="all, delete-orphan",
    )


class Message(Base):
    __tablename__ = "messages"
    __table_args__ = (
        Index("idx_messages_conversation_id_id", "conversation_id", desc("id")),
        Index(
            "idx_messages_conv_user_recent",
            "conversation_id",
            desc("created_at"),
            desc("id"),
            postgresql_where=text("sender_type = 'user'"),
        ),
        Index("idx_messages_merge_history_id", "merge_history_id"),
        {"comment": "会话消息分片表"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger,
        primary_key=True,
        autoincrement=True,
        comment="消息主键 ID",
    )
    conversation_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
        comment="所属会话 ID",
    )
    sender_type: Mapped[MessageSenderType] = mapped_column(
        SQLEnum(
            MessageSenderType,
            name="message_sender_type_enum",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
            validate_strings=True,
        ),
        nullable=False,
        comment="消息发送方类型",
    )
    content: Mapped[str] = mapped_column(Text, nullable=False, comment="消息内容")
    emotion: Mapped[str | None] = mapped_column(
        String(32),
        nullable=True,
        default=None,
        comment="assistant 回复的短期心情状态",
    )
    merge_history_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("merge_history.id", ondelete="SET NULL"),
        nullable=True,
        default=None,
        comment="关联合并轮次 ID",
    )
    turn_sequence: Mapped[int | None] = mapped_column(Integer, nullable=True, default=None, comment="会话轮次序号")
    message_group_type: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="default",
        comment="消息分组类型",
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

    conversation: Mapped["Conversation"] = relationship(back_populates="messages")
    merge_history: Mapped["MergeHistory | None"] = relationship(back_populates="messages")


class MergeHistory(Base):
    __tablename__ = "merge_history"
    __table_args__ = (
        UniqueConstraint("conversation_id", "turn_index", name="uk_merge_history_conversation_turn"),
        UniqueConstraint("conversation_id", "idempotency_key", name="uk_merge_history_conversation_idempotency_key"),
        CheckConstraint("turn_kind in ('user', 'proactive')", name="ck_merge_history_turn_kind"),
        Index("idx_merge_history_character_id", "character_id"),
        Index(
            "idx_merge_history_uncompressed_turn",
            "conversation_id",
            desc("turn_index"),
            postgresql_where=text("compressed_at IS NULL"),
        ),
        {"comment": "合并窗口处理后的对话轮次表"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger,
        primary_key=True,
        autoincrement=True,
        comment="合并轮次主键 ID",
    )
    conversation_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
        comment="所属会话 ID",
    )
    character_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("characters.id", ondelete="CASCADE"),
        nullable=False,
        comment="角色 ID",
    )
    turn_index: Mapped[int] = mapped_column(Integer, nullable=False, comment="会话轮次序号")
    idempotency_key: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="幂等键",
    )
    source_user_message_ids: Mapped[list[int]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="来源用户消息 ID 列表",
    )
    merged_user_content: Mapped[str] = mapped_column(Text, nullable=False, comment="合并后的用户输入内容")
    assistant_content: Mapped[str] = mapped_column(Text, nullable=False, comment="助手完整可见回复内容")
    turn_kind: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="user",
        server_default="user",
        comment="轮次语义：真实用户消息或桌宠主动互动",
    )
    compressed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="历史压缩时间",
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

    conversation: Mapped["Conversation"] = relationship(back_populates="merge_histories")
    character: Mapped["Character"] = relationship(back_populates="merge_histories")
    messages: Mapped[list["Message"]] = relationship(back_populates="merge_history")
