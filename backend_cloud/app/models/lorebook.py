from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Index, Integer, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.mutable import MutableList
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class LorebookEntry(Base):
    __tablename__ = "lorebook_entries"
    __table_args__ = (
        Index("idx_lorebook_entries_character_enabled", "character_id", "enabled"),
        Index("idx_lorebook_entries_character_priority", "character_id", "priority"),
        {"comment": "角色 Lorebook 设定触发条目表"},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True, comment="Lorebook 条目主键 ID")
    character_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("characters.id", ondelete="CASCADE"),
        nullable=False,
        comment="所属角色 ID",
    )
    title: Mapped[str] = mapped_column(String(128), nullable=False, comment="条目标题")
    content: Mapped[str] = mapped_column(Text, nullable=False, comment="触发后注入 prompt 的设定内容")
    trigger_type: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="keyword",
        server_default=text("'keyword'"),
        comment="触发类型：keyword、regex、semantic、always",
    )
    trigger_keys: Mapped[list[str]] = mapped_column(
        "keys",
        MutableList.as_mutable(JSONB),
        nullable=False,
        default=list,
        comment="关键词触发列表",
    )
    regex_pattern: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
        default=None,
        comment="正则触发表达式",
    )
    priority: Mapped[int] = mapped_column(Integer, nullable=False, default=50, comment="注入优先级，数值越大越优先")
    token_budget: Mapped[int] = mapped_column(Integer, nullable=False, default=200, comment="单条设定的 token 预算")
    enabled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
        comment="是否启用该条目",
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
