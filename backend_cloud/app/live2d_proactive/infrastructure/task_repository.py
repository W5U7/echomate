"""Persistence for the single durable Live2D proactive task state."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only

from app.live2d_proactive.domain.policies import normalize_optional_text, normalize_task_id
from app.models.live2d_proactive_task import Live2DProactiveTask


async def get_live2d_proactive_task_by_task_id(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    task_id: str,
) -> Live2DProactiveTask | None:
    normalized_task_id = normalize_task_id(task_id)
    if not normalized_task_id:
        return None
    stmt = (
        select(Live2DProactiveTask)
        .where(
            Live2DProactiveTask.user_id == user_id,
            Live2DProactiveTask.character_id == character_id,
            Live2DProactiveTask.task_id == normalized_task_id,
        )
        .limit(1)
    )
    return (await db.execute(stmt)).scalars().first()


async def get_live2d_proactive_task_by_candidate(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    candidate_id: str,
) -> Live2DProactiveTask | None:
    stmt = (
        select(Live2DProactiveTask)
        .where(
            Live2DProactiveTask.user_id == user_id,
            Live2DProactiveTask.character_id == character_id,
            Live2DProactiveTask.candidate_id == candidate_id,
        )
        .limit(1)
    )
    return (await db.execute(stmt)).scalars().first()


async def get_latest_live2d_frequency_task(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
) -> Live2DProactiveTask | None:
    """Return the latest accepted periodic task, including legacy idle records."""
    stmt = (
        select(Live2DProactiveTask)
        .where(
            Live2DProactiveTask.user_id == user_id,
            Live2DProactiveTask.character_id == character_id,
            Live2DProactiveTask.status != "failed",
            or_(
                and_(
                    Live2DProactiveTask.source == "system_nudge",
                    Live2DProactiveTask.trigger_type == "schedule",
                ),
                and_(
                    Live2DProactiveTask.source == "proactive_idle",
                    Live2DProactiveTask.trigger_type == "idle",
                ),
                and_(
                    Live2DProactiveTask.source == "proactive_screen_observation",
                    Live2DProactiveTask.trigger_type == "screen",
                ),
            ),
        )
        .order_by(Live2DProactiveTask.created_at.desc(), Live2DProactiveTask.id.desc())
        .limit(1)
    )
    return (await db.execute(stmt)).scalars().first()


async def list_live2d_proactive_tasks(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    limit: int = 20,
) -> list[Live2DProactiveTask]:
    stmt = (
        select(Live2DProactiveTask)
        .options(
            load_only(
                Live2DProactiveTask.id,
                Live2DProactiveTask.task_id,
                Live2DProactiveTask.candidate_id,
                Live2DProactiveTask.user_id,
                Live2DProactiveTask.character_id,
                Live2DProactiveTask.conversation_id,
                Live2DProactiveTask.status,
                Live2DProactiveTask.source,
                Live2DProactiveTask.trigger_type,
                Live2DProactiveTask.observation_id,
                Live2DProactiveTask.trace_id,
                Live2DProactiveTask.merge_history_id,
                Live2DProactiveTask.last_error_type,
                Live2DProactiveTask.last_error_message,
                Live2DProactiveTask.skip_reason,
                Live2DProactiveTask.skip_similarity,
                Live2DProactiveTask.skip_matched_merge_history_id,
                Live2DProactiveTask.attempt_count,
                Live2DProactiveTask.max_attempts,
                Live2DProactiveTask.processing_started_at,
                Live2DProactiveTask.completed_at,
                Live2DProactiveTask.failed_at,
                Live2DProactiveTask.created_at,
                Live2DProactiveTask.updated_at,
            )
        )
        .where(
            Live2DProactiveTask.user_id == user_id,
            Live2DProactiveTask.character_id == character_id,
        )
        .order_by(Live2DProactiveTask.created_at.desc(), Live2DProactiveTask.id.desc())
        .limit(min(max(1, int(limit)), 100))
    )
    return list((await db.execute(stmt)).scalars().all())


async def create_live2d_proactive_task(
    db: AsyncSession,
    *,
    task_id: str,
    candidate_id: str,
    user_id: int,
    character_id: int,
    conversation_id: int,
    source: str,
    trigger_type: str,
    observation_id: str | None,
    trace_id: str | None,
    payload_version: int,
    execution_payload: dict[str, object],
    max_attempts: int,
    next_retry_at: datetime,
) -> Live2DProactiveTask:
    now = datetime.now(timezone.utc)
    row = Live2DProactiveTask(
        task_id=normalize_task_id(task_id),
        candidate_id=candidate_id[:64],
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation_id,
        status="queued",
        source=source[:64],
        trigger_type=trigger_type[:64],
        observation_id=normalize_optional_text(observation_id, 128),
        trace_id=normalize_optional_text(trace_id, 64),
        payload_version=max(1, int(payload_version)),
        execution_payload=dict(execution_payload),
        attempt_count=0,
        max_attempts=max(1, int(max_attempts)),
        next_retry_at=next_retry_at,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    await db.flush()
    return row


__all__ = [
    "create_live2d_proactive_task",
    "get_latest_live2d_frequency_task",
    "get_live2d_proactive_task_by_candidate",
    "get_live2d_proactive_task_by_task_id",
    "list_live2d_proactive_tasks",
]
