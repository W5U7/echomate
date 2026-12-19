"""Create the one durable task used by Live2D proactive generation."""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.live2d import Live2DProactiveSource, Live2DProactiveTriggerType
from app.contracts.message import InboundUserMessageCommand, PendingMessageBatch
from app.conversation.public import commit_or_rollback
from app.core.trace_ids import normalize_trace_id
from app.crud.character import get_profile_by_character_id
from app.live2d_proactive.application.decision_support import normalize_candidate_id
from app.live2d_proactive.application.execution_payload import serialize_proactive_batch
from app.live2d_proactive.application.preparation import prepare_live2d_proactive_conversation
from app.live2d_proactive.application.results import ProactiveMessageAttemptResult
from app.live2d_proactive.application.runtime_config import resolve_live2d_proactive_frequency
from app.live2d_proactive.application.runtime_context import (
    build_live2d_proactive_instruction,
    build_proactive_runtime_context,
    resolve_interaction_type,
)
from app.live2d_proactive.application.wakeup import notify_proactive_task_enqueued
from app.live2d_proactive.contracts import DecisionResolver, FrequencyResolver, TraceIdNormalizer
from app.live2d_proactive.domain.policies import Live2DProactiveDecider, resolve_next_check_after_seconds
from app.live2d_proactive.infrastructure.task_repository import (
    create_live2d_proactive_task,
    get_latest_live2d_frequency_task,
    get_live2d_proactive_task_by_candidate,
)
from app.models.live2d_proactive_task import Live2DProactiveTask


async def enqueue_live2d_proactive_message(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    candidate_id: str | None = None,
    topic: str | None,
    trace_id: str | None,
    trigger_type: Live2DProactiveTriggerType = "schedule",
    source: Live2DProactiveSource = "system_nudge",
    observation_id: str | None = None,
    frequency_resolver: FrequencyResolver = resolve_live2d_proactive_frequency,
    decision_resolver: DecisionResolver | None = None,
    trace_id_normalizer: TraceIdNormalizer = normalize_trace_id,
) -> ProactiveMessageAttemptResult:
    effective_decision_resolver = (
        decision_resolver if decision_resolver is not None else Live2DProactiveDecider().decide
    )
    conversation = await prepare_live2d_proactive_conversation(
        db=db,
        user_id=user_id,
        character_id=character_id,
    )
    effective_candidate_id = normalize_candidate_id(candidate_id)
    existing_task = await get_live2d_proactive_task_by_candidate(
        db,
        user_id=user_id,
        character_id=character_id,
        candidate_id=effective_candidate_id,
    )
    if existing_task is not None:
        await _release_row_lock(db)
        return _build_replayed_attempt_result(task=existing_task)

    profile = await get_profile_by_character_id(db=db, character_id=character_id)
    frequency_config = frequency_resolver(
        profile.reply_strategy if profile is not None else None
    )
    latest_task = await get_latest_live2d_frequency_task(
        db,
        user_id=user_id,
        character_id=character_id,
    )

    now = datetime.now(timezone.utc)
    effective_trace_id = trace_id_normalizer(trace_id)
    request_id = uuid4().hex
    decision = effective_decision_resolver(
        trigger_type=trigger_type,
        source=source,
        frequency_config=frequency_config,
        last_frequency_attempt_at=latest_task.created_at if latest_task else None,
        now=now,
    )
    next_check_after_seconds = resolve_next_check_after_seconds(
        decision=decision,
        frequency_config=frequency_config,
        trigger_type=trigger_type,
        source=source,
    )
    if not decision.should_enqueue:
        await _release_row_lock(db)
        return ProactiveMessageAttemptResult(
            status="skipped",
            skip_reason=decision.reason,
            retry_after_seconds=decision.retry_after_seconds,
            next_check_after_seconds=next_check_after_seconds,
        )

    interaction_type = resolve_interaction_type(trigger_type=trigger_type)
    runtime_instruction = build_live2d_proactive_instruction(interaction_type=interaction_type)
    command = InboundUserMessageCommand(
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation.id,
        user_message_id=None,
        raw_text=runtime_instruction,
        normalized_text=runtime_instruction,
        request_id=request_id,
        trace_id=effective_trace_id,
        received_at=now,
    )
    proactive_context = build_proactive_runtime_context(
        source=source,
        trigger_type=trigger_type,
        observation_id=observation_id,
        interaction_type=interaction_type,
        requested_topic=topic,
    )
    batch = PendingMessageBatch(
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation.id,
        request_ids=[request_id],
        messages=[command],
        merged_text=runtime_instruction,
        window_started_at=now,
        window_closed_at=now,
        trace_id=effective_trace_id,
        source=source,
        display_target="live2d",
        trigger_type=trigger_type,
        observation_id=observation_id,
        companion_mode=True,
        proactive_context=proactive_context,
        turn_kind="proactive",
    )
    await create_live2d_proactive_task(
        db,
        task_id=request_id,
        candidate_id=effective_candidate_id,
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation.id,
        source=source,
        trigger_type=trigger_type,
        observation_id=observation_id,
        trace_id=effective_trace_id,
        execution_payload=serialize_proactive_batch(batch),
        max_attempts=3,
        next_retry_at=now,
    )
    await commit_or_rollback(db)
    notify_proactive_task_enqueued()
    return ProactiveMessageAttemptResult(
        task_id=request_id,
        status="queued",
        next_check_after_seconds=next_check_after_seconds,
    )


async def _release_row_lock(db: AsyncSession) -> None:
    """在持有 Character FOR UPDATE 早退时立即回滚事务释放行锁。"""
    rollback = getattr(db, "rollback", None)
    if callable(rollback):
        await rollback()


def _build_replayed_attempt_result(
    *,
    task: Live2DProactiveTask,
) -> ProactiveMessageAttemptResult:
    return ProactiveMessageAttemptResult(
        task_id=task.task_id,
        status="queued",
    )


__all__ = [
    "enqueue_live2d_proactive_message",
]
