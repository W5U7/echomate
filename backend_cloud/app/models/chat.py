from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, Enum as SQLEnum, ForeignKey, Index, Integer, String, Text, UniqueConstraint, desc, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.mutable import MutableList
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.enums import ConversationChannel, MergeHistoryStatus, MessageDeadLetterStatus, MessageSenderType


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
    context_compressed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="最近一次上下文压缩时间",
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
            postgresql_where=text("status = 'completed' AND compressed_at IS NULL"),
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
    source_assistant_message_ids: Mapped[list[int]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="生成的助手消息 ID 列表",
    )
    merged_user_content: Mapped[str] = mapped_column(Text, nullable=False, comment="合并后的用户输入内容")
    assistant_content: Mapped[str] = mapped_column(Text, nullable=False, comment="助手完整可见回复内容")
    assistant_chunks: Mapped[list[str]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="助手回复分片列表",
    )
    request_ids: Mapped[list[str]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="关联请求 ID 列表",
    )
    trace_id: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None, comment="链路追踪 ID")
    source: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        default="user_message",
        server_default="user_message",
        comment="消息来源",
    )
    turn_kind: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="user",
        server_default="user",
        comment="轮次语义：真实用户消息或桌宠主动互动",
    )
    status: Mapped[MergeHistoryStatus] = mapped_column(
        SQLEnum(
            MergeHistoryStatus,
            name="merge_history_status_enum",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
            validate_strings=True,
        ),
        nullable=False,
        default=MergeHistoryStatus.COMPLETED,
        server_default=text("'completed'"),
        comment="合并轮次处理状态",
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


class MessageDeadLetter(Base):
    __tablename__ = "message_dead_letters"
    __table_args__ = (
        Index("idx_message_dead_letters_conversation_id", "conversation_id"),
        Index("idx_message_dead_letters_character_id", "character_id"),
        Index("idx_message_dead_letters_user_id", "user_id"),
        Index("idx_message_dead_letters_status", "status"),
        Index("idx_message_dead_letters_failed_at", "failed_at"),
        {"comment": "消息处理失败死信表"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger,
        primary_key=True,
        autoincrement=True,
        comment="死信主键 ID",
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
    conversation_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
        comment="会话 ID",
    )
    request_ids: Mapped[list[str]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="关联请求 ID 列表",
    )
    source_user_message_ids: Mapped[list[int]] = mapped_column(
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="来源用户消息 ID 列表",
    )
    merged_text: Mapped[str] = mapped_column(Text, nullable=False, comment="失败时的合并用户输入")
    trace_id: Mapped[str | None] = mapped_column(Text, nullable=True, default=None, comment="链路追踪 ID")
    retry_count: Mapped[int] = mapped_column(
        nullable=False,
        default=0,
        server_default=text("0"),
        comment="已重试次数",
    )
    error_message: Mapped[str] = mapped_column(Text, nullable=False, comment="失败错误信息")
    status: Mapped[MessageDeadLetterStatus] = mapped_column(
        SQLEnum(
            MessageDeadLetterStatus,
            name="message_dead_letter_status_enum",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
            validate_strings=True,
        ),
        nullable=False,
        default=MessageDeadLetterStatus.PENDING,
        server_default=text("'pending'"),
        comment="死信处理状态",
    )
    failed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        comment="失败时间",
    )
    handled_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="处理完成时间",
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
