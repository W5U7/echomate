from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    asc,
    desc,
    func,
    nulls_first,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.mutable import MutableDict
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Live2DProactiveTask(Base):
    __tablename__ = "live2d_proactive_tasks"
    __table_args__ = (
        UniqueConstraint("task_id", name="uq_live2d_proactive_tasks_task_id"),
        UniqueConstraint(
            "user_id",
            "character_id",
            "candidate_id",
            name="uq_live2d_proactive_tasks_candidate",
        ),
        Index("idx_live2d_proactive_tasks_character_id", "character_id"),
        Index("idx_live2d_proactive_tasks_conversation_id", "conversation_id"),
        Index(
            "idx_live2d_proactive_tasks_owner_status",
            "user_id",
            "character_id",
            "status",
        ),
        Index(
            "idx_live2d_proactive_tasks_owner_recent",
            "user_id",
            "character_id",
            desc("created_at"),
            desc("id"),
            postgresql_where=text("status <> 'failed'"),
        ),
        Index(
            "idx_live2d_proactive_tasks_claim_queued",
            nulls_first(asc("next_retry_at")),
            asc("id"),
            postgresql_where=text("status = 'queued'"),
        ),
        Index(
            "idx_live2d_proactive_tasks_processing_lease",
            "lease_expires_at",
            postgresql_where=text("status = 'processing'"),
        ),
        Index(
            "idx_live2d_proactive_tasks_terminal_created",
            "created_at",
            postgresql_where=text("status IN ('completed', 'failed', 'skipped')"),
        ),
        {"comment": "Live2D proactive task summary"},
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True, comment="Task primary key")
    task_id: Mapped[str] = mapped_column(String(64), nullable=False, comment="Proactive task ID")
    candidate_id: Mapped[str] = mapped_column(String(64), nullable=False, comment="Stable proactive candidate ID")
    user_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        comment="User ID",
    )
    character_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("characters.id", ondelete="CASCADE"),
        nullable=False,
        comment="Character ID",
    )
    conversation_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
        comment="Live2D conversation ID",
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, comment="Task lifecycle status")
    source: Mapped[str] = mapped_column(String(64), nullable=False, comment="Proactive source")
    trigger_type: Mapped[str] = mapped_column(String(64), nullable=False, comment="Trigger type")
    observation_id: Mapped[str | None] = mapped_column(String(128), nullable=True, default=None, comment="Screen observation ID")
    trace_id: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None, comment="Trace ID")
    merge_history_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, default=None, comment="Completed merge history ID")
    last_error_type: Mapped[str | None] = mapped_column(String(128), nullable=True, default=None, comment="Last error type")
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True, default=None, comment="Last error message")
    skip_reason: Mapped[str | None] = mapped_column(String(64), nullable=True, default=None, comment="Skip reason when suppressed")
    skip_similarity: Mapped[float | None] = mapped_column(Float, nullable=True, default=None, comment="Reply guard similarity score when suppressed")
    skip_matched_merge_history_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, default=None, comment="Matched merge history ID when suppressed")
    payload_version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default=text("1"),
        comment="Execution payload contract version",
    )
    execution_payload: Mapped[dict[str, object] | None] = mapped_column(
        MutableDict.as_mutable(JSONB),
        nullable=True,
        default=None,
        comment="Durable proactive generation input",
    )
    attempt_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
        comment="Claimed execution attempt count",
    )
    max_attempts: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=3,
        server_default=text("3"),
        comment="Maximum execution attempts",
    )
    next_retry_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="Earliest time the task may be claimed again",
    )
    last_attempt_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="Most recent claim time",
    )
    lease_owner: Mapped[str | None] = mapped_column(
        String(128), nullable=True, default=None, comment="Worker holding the current lease"
    )
    lease_token: Mapped[str | None] = mapped_column(
        String(64), nullable=True, default=None, comment="Current fencing token"
    )
    lease_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="Current lease expiration time",
    )
    processing_started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
        comment="Processing started time",
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None, comment="Completed time")
    failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, default=None, comment="Failed time")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        comment="Created time",
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        default=func.now(),
        onupdate=func.now(),
        comment="Updated time",
    )
