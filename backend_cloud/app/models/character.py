from __future__ import annotations

from datetime import datetime
from typing import TypeAlias

from sqlalchemy import BigInteger, DateTime, ForeignKey, Index, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.mutable import MutableDict
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


JSONScalar: TypeAlias = str | int | float | bool | None
JSONValue: TypeAlias = JSONScalar | dict[str, "JSONValue"] | list["JSONValue"]
JSONObject: TypeAlias = dict[str, JSONValue]


class Character(Base):
    __tablename__ = "characters"
    __table_args__ = (
        Index("idx_user_id", "user_id"),
        {"comment": "角色基础信息表"},
    )

    id: Mapped[int] = mapped_column(
        BigInteger,
        primary_key=True,
        autoincrement=True,
        comment="角色主键 ID",
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        comment="所属用户 ID",
    )
    name: Mapped[str] = mapped_column(String(64), nullable=False, comment="角色名称")
    avatar_url: Mapped[str | None] = mapped_column(String(255), nullable=True, default=None, comment="角色头像 URL")
    short_description: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
        default=None,
        comment="角色短描述",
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

    user: Mapped["User"] = relationship(back_populates="characters")
    profile: Mapped["CharacterProfile | None"] = relationship(
        back_populates="character",
        cascade="all, delete-orphan",
    )
    conversations: Mapped[list["Conversation"]] = relationship(
        back_populates="character",
        cascade="all, delete-orphan",
    )
    merge_histories: Mapped[list["MergeHistory"]] = relationship(
        back_populates="character",
        cascade="all, delete-orphan",
    )


class CharacterProfile(Base):
    __tablename__ = "character_profiles"
    __table_args__ = {"comment": "角色详细配置表"}

    id: Mapped[int] = mapped_column(
        BigInteger,
        primary_key=True,
        autoincrement=True,
        comment="角色配置主键 ID",
    )
    character_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("characters.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        comment="关联角色 ID",
    )

    personality_traits: Mapped[str | None] = mapped_column(Text, nullable=True, default=None, comment="角色性格特征")
    speaking_style: Mapped[str | None] = mapped_column(Text, nullable=True, default=None, comment="角色说话风格")
    system_prompt: Mapped[str | None] = mapped_column(Text, nullable=True, default=None, comment="角色系统提示词")
    reply_strategy: Mapped[JSONObject] = mapped_column(
        MutableDict.as_mutable(JSONB),
        nullable=False,
        comment="回复策略配置",
    )
    proactive_policy_state: Mapped[JSONObject] = mapped_column(
        MutableDict.as_mutable(JSONB),
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
        comment="桌宠主动策略状态（AIMD退避/话题亲和度/每日预算）",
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

    character: Mapped["Character"] = relationship(back_populates="profile")
