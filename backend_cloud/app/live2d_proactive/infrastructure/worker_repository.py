"""Database claim, lease and fenced lifecycle writes for the proactive worker."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import and_, exists, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models.character import Character
from app.models.live2d_proactive_task import Live2DProactiveTask


@dataclass(frozen=True, slots=True)
class ClaimedProactiveTask:
    task_id: str
    user_id: int
    character_id: int
    conversation_id: int
    lease_owner: str
    lease_token: str
    attempt_count: int
    max_attempts: int
    execution_payload: dict[str, object]


async def claim_next_live2d_proactive_task(
    db: AsyncSession,
    *,
    lease_owner: str,
    lease_seconds: float,
    now: datetime | None = None,
) -> ClaimedProactiveTask | None:
    """Atomically claim one due task while serializing claims per character."""
    checked_at = now or datetime.now(timezone.utc)
    active = aliased(Live2DProactiveTask)
    active_owner_task = exists(
        select(active.id).where(
            active.user_id == Live2DProactiveTask.user_id,
            active.character_id == Live2DProactiveTask.character_id,
            active.id != Live2DProactiveTask.id,
            active.status == "processing",
            active.lease_expires_at.is_not(None),
            active.lease_expires_at > checked_at,
        )
    )
    due_queued = and_(
        Live2DProactiveTask.status == "queued",
        or_(
            Live2DProactiveTask.next_retry_at.is_(None),
            Live2DProactiveTask.next_retry_at <= checked_at,
        ),
    )
    expired_processing = and_(
        Live2DProactiveTask.status == "processing",
        or_(
            Live2DProactiveTask.lease_expires_at.is_(None),
            Live2DProactiveTask.lease_expires_at <= checked_at,
        ),
    )
    stmt = (
        select(Live2DProactiveTask)
        .where(
            or_(due_queued, expired_processing),
            ~active_owner_task,
        )
        .order_by(
            Live2DProactiveTask.next_retry_at.asc().nulls_first(),
            Live2DProactiveTask.id.asc(),
        )
        .with_for_update(skip_locked=True)
        .limit(1)
    )
    row = (await db.execute(stmt)).scalars().first()
    if row is None:
        return None

    character_stmt = (
        select(Character.id)
        .where(Character.id == row.character_id, Character.user_id == row.user_id)
        .with_for_update()
    )
    character_id = (await db.execute(character_stmt)).scalar_one_or_none()
    if character_id is None:
        await _mark_unclaimable_task_failed(
            db,
            row=row,
            now=checked_at,
            error_type="ProactiveOwnershipMismatch",
            error_message="Task character ownership is no longer valid",
        )
        return None

    competing_stmt = (
        select(active.id)
        .where(
            active.user_id == row.user_id,
            active.character_id == row.character_id,
            active.id != row.id,
            active.status == "processing",
            active.lease_expires_at.is_not(None),
            active.lease_expires_at > checked_at,
        )
        .limit(1)
    )
    if (await db.execute(competing_stmt)).scalar_one_or_none() is not None:
        return None

    if row.attempt_count >= row.max_attempts:
        await _mark_unclaimable_task_failed(
            db,
            row=row,
            now=checked_at,
            error_type="ProactiveAttemptsExhausted",
            error_message="Task lease expired after the maximum execution attempts",
        )
        return None
    if not isinstance(row.execution_payload, dict):
        await _mark_unclaimable_task_failed(
            db,
            row=row,
            now=checked_at,
            error_type="MissingExecutionPayload",
            error_message="Task has no durable proactive execution payload",
        )
        return None

    token = uuid4().hex
    owner = lease_owner.strip()[:128]
    if not owner:
        raise ValueError("lease_owner must not be empty")
    row.status = "processing"
    row.attempt_count += 1
    row.last_attempt_at = checked_at
    row.processing_started_at = row.processing_started_at or checked_at
    row.next_retry_at = None
    row.lease_owner = owner
    row.lease_token = token
    row.lease_expires_at = checked_at + timedelta(seconds=max(1.0, lease_seconds))
    row.last_error_type = None
    row.last_error_message = None
    row.skip_reason = None
    row.skip_similarity = None
    row.skip_matched_merge_history_id = None
    row.updated_at = checked_at

    await db.flush()
    payload = row.execution_payload
    assert isinstance(payload, dict)
    return ClaimedProactiveTask(
        task_id=row.task_id,
        user_id=row.user_id,
        character_id=row.character_id,
        conversation_id=row.conversation_id,
        lease_owner=owner,
        lease_token=token,
        attempt_count=row.attempt_count,
        max_attempts=row.max_attempts,
        execution_payload=dict(payload),
    )


async def renew_live2d_proactive_lease(
    db: AsyncSession,
    *,
    task_id: str,
    lease_owner: str,
    lease_token: str,
    lease_seconds: float,
    now: datetime | None = None,
) -> bool:
    checked_at = now or datetime.now(timezone.utc)
    stmt = (
        update(Live2DProactiveTask)
        .where(
            Live2DProactiveTask.task_id == task_id,
            Live2DProactiveTask.status == "processing",
            Live2DProactiveTask.lease_owner == lease_owner,
            Live2DProactiveTask.lease_token == lease_token,
        )
        .values(
            lease_expires_at=checked_at + timedelta(seconds=max(1.0, lease_seconds)),
            updated_at=checked_at,
        )
    )
    result = await db.execute(stmt)
    return int(result.rowcount or 0) == 1


async def has_current_live2d_proactive_lease(
    db: AsyncSession,
    *,
    task_id: str,
    lease_owner: str,
    lease_token: str,
    now: datetime | None = None,
) -> bool:
    checked_at = now or datetime.now(timezone.utc)
    stmt = select(
        exists().where(
            Live2DProactiveTask.task_id == task_id,
            Live2DProactiveTask.status == "processing",
            Live2DProactiveTask.lease_owner == lease_owner,
            Live2DProactiveTask.lease_token == lease_token,
            Live2DProactiveTask.lease_expires_at > checked_at,
        )
    )
    return bool((await db.execute(stmt)).scalar_one())


async def complete_claimed_live2d_proactive_task(
    db: AsyncSession,
    *,
    claim: ClaimedProactiveTask,
    merge_history_id: int,
    now: datetime | None = None,
) -> bool:
    checked_at = now or datetime.now(timezone.utc)
    row = await _get_claimed_task(db, claim=claim)
    if row is None:
        return False
    row.status = "completed"
    row.merge_history_id = merge_history_id
    row.completed_at = checked_at
    row.failed_at = None
    row.last_error_type = None
    row.last_error_message = None
    row.skip_reason = None
    row.skip_similarity = None
    row.skip_matched_merge_history_id = None
    _release_lease(row, now=checked_at)
    await db.flush()
    return True


async def skip_claimed_live2d_proactive_task(
    db: AsyncSession,
    *,
    claim: ClaimedProactiveTask,
    reason: str,
    similarity: float,
    matched_merge_history_id: int | None,
    now: datetime | None = None,
) -> bool:
    checked_at = now or datetime.now(timezone.utc)
    row = await _get_claimed_task(db, claim=claim)
    if row is None:
        return False
    normalized_reason = reason.strip()[:64] if isinstance(reason, str) else ""
    row.status = "skipped"
    row.completed_at = checked_at
    row.failed_at = None
    row.last_error_type = None
    row.last_error_message = None
    row.skip_reason = normalized_reason or "duplicate_content"
    row.skip_similarity = float(similarity)
    row.skip_matched_merge_history_id = matched_merge_history_id
    _release_lease(row, now=checked_at)
    await db.flush()
    return True


async def retry_claimed_live2d_proactive_task(
    db: AsyncSession,
    *,
    claim: ClaimedProactiveTask,
    error_type: str,
    error_message: str,
    next_retry_at: datetime,
    now: datetime | None = None,
) -> bool:
    checked_at = now or datetime.now(timezone.utc)
    row = await _get_claimed_task(db, claim=claim)
    if row is None:
        return False
    row.status = "queued"
    row.next_retry_at = next_retry_at
    row.last_error_type = error_type[:128]
    row.last_error_message = error_message[:4000]
    _release_lease(row, now=checked_at)
    await db.flush()
    return True


async def fail_claimed_live2d_proactive_task(
    db: AsyncSession,
    *,
    claim: ClaimedProactiveTask,
    error_type: str,
    error_message: str,
    now: datetime | None = None,
) -> bool:
    checked_at = now or datetime.now(timezone.utc)
    row = await _get_claimed_task(db, claim=claim)
    if row is None:
        return False
    row.status = "failed"
    row.failed_at = checked_at
    row.last_error_type = error_type[:128]
    row.last_error_message = error_message[:4000]
    _release_lease(row, now=checked_at)
    await db.flush()
    return True


async def _get_claimed_task(
    db: AsyncSession,
    *,
    claim: ClaimedProactiveTask,
) -> Live2DProactiveTask | None:
    stmt = (
        select(Live2DProactiveTask)
        .where(
            Live2DProactiveTask.task_id == claim.task_id,
            Live2DProactiveTask.status == "processing",
            Live2DProactiveTask.lease_owner == claim.lease_owner,
            Live2DProactiveTask.lease_token == claim.lease_token,
        )
        .with_for_update()
        .limit(1)
    )
    return (await db.execute(stmt)).scalars().first()


async def _mark_unclaimable_task_failed(
    db: AsyncSession,
    *,
    row: Live2DProactiveTask,
    now: datetime,
    error_type: str,
    error_message: str,
) -> None:
    row.status = "failed"
    row.failed_at = now
    row.last_error_type = error_type
    row.last_error_message = error_message
    _release_lease(row, now=now)
    await db.flush()


def _release_lease(row: Live2DProactiveTask, *, now: datetime) -> None:
    row.lease_owner = None
    row.lease_token = None
    row.lease_expires_at = None
    row.updated_at = now


__all__ = [
    "ClaimedProactiveTask",
    "claim_next_live2d_proactive_task",
    "complete_claimed_live2d_proactive_task",
    "fail_claimed_live2d_proactive_task",
    "has_current_live2d_proactive_lease",
    "renew_live2d_proactive_lease",
    "retry_claimed_live2d_proactive_task",
    "skip_claimed_live2d_proactive_task",
]
