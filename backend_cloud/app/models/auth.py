from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import BigInteger, Date, DateTime, Enum as SQLEnum, ForeignKey, Index, String, UniqueConstraint, func, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.enums import UserGender, UserStatus


class User(Base):
    __tablename__ = "users"
    __table_args__ = {"comment": "用户账号表"}

    id: Mapped[int] = mapped_column(
        BigInteger,
        primary_key=True,
        autoincrement=True,
        comment="用户主键 ID",
    )
    account: Mapped[str] = mapped_column(String(128), nullable=False, unique=True, comment="登录账号，唯一")
    role_type: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="user",
        server_default=text("'user'"),
        comment="用户角色类型",
    )
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False, comment="密码哈希")
    password_reset_question: Mapped[str | None] = mapped_column(
        String(128),
        nullable=True,
        default=None,
        comment="密码找回密保问题",
    )
    password_reset_answer_hash: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
        default=None,
        comment="密码找回密保答案哈希",
    )
    nickname: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None, comment="用户昵称")
    gender: Mapped[UserGender | None] = mapped_column(
        SQLEnum(
            UserGender,
            name="user_gender_enum",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
            validate_strings=True,
        ),
        nullable=True,
        default=None,
        comment="用户性别",
    )
    birthday: Mapped[date | None] = mapped_column(Date, nullable=True, default=None, comment="用户生日")
    avatar_url: Mapped[str | None] = mapped_column(String(255), nullable=True, default=None, comment="用户头像 URL")
    status: Mapped[UserStatus] = mapped_column(
        SQLEnum(
            UserStatus,
            name="user_status_enum",
            values_callable=lambda enum_cls: [item.value for item in enum_cls],
            validate_strings=True,
        ),
        nullable=False,
        default=UserStatus.ACTIVE,
        server_default=text("'active'"),
        comment="账号状态",
    )
    last_login_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="最近登录时间",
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
        onupdate=func.now(),
        comment="更新时间",
    )

    characters: Mapped[list["Character"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    conversations: Mapped[list["Conversation"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    sessions: Mapped[list["UserSession"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )


class UserSession(Base):
    __tablename__ = "user_sessions"
    __table_args__ = (
        UniqueConstraint("session_id", name="uk_user_sessions_session_id"),
        UniqueConstraint("refresh_token_hash", name="uk_user_sessions_refresh_token_hash"),
        Index("idx_user_sessions_user_id", "user_id"),
        Index("idx_user_sessions_expires_at", "expires_at"),
        Index(
            "idx_user_sessions_revoked_at",
            "revoked_at",
            postgresql_where=text("revoked_at IS NOT NULL"),
        ),
        {"comment": "用户登录会话表"},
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
        comment="所属用户 ID",
    )
    session_id: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        comment="JWT 会话标识 sid",
    )
    refresh_jti: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        comment="当前刷新令牌 JWT ID",
    )
    refresh_token_hash: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        comment="当前刷新令牌哈希",
    )
    user_agent: Mapped[str | None] = mapped_column(
        String(512),
        nullable=True,
        default=None,
        comment="登录设备 User-Agent",
    )
    ip_address: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        default=None,
        comment="最近一次认证 IP",
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        comment="刷新会话过期时间",
    )
    last_used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="最近一次刷新时间",
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="会话撤销时间",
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

    user: Mapped["User"] = relationship(back_populates="sessions")
