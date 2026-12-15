"""Create the one durable task used by Live2D proactive generation."""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.live2d import Live2DProactiveSource, Live2DProactiveTriggerType
from app.contracts.message import InboundUserMessageCommand, PendingMessageBatch
from app.core.errors import ValidationError
from app.crud.character import get_profile_by_character_id
from app.conversation.public import commit_or_rollback
from app.live2d_proactive.application.decision_support import normalize_candidate_id
from app.live2d_proactive.domain.policies import resolve_next_check_after_seconds
from app.live2d_proactive.application.decision_ticket import validate_decision_ticket
from app.live2d_proactive.application.execution_payload import (
    LIVE2D_PROACTIVE_PAYLOAD_VERSION,
    serialize_proactive_batch,
)
from app.live2d_proactive.application.preparation import prepare_live2d_proactive_conversation
from app.live2d_proactive.application.results import ProactiveMessageAttemptResult
from app.live2d_proactive.application.runtime_context import (
    build_live2d_proactive_instruction,
    build_proactive_runtime_context,
    is_screen_observation_source,
    resolve_interaction_type,
)
from app.live2d_proactive.contracts import DecisionResolver, FrequencyResolver, TraceIdNormalizer
from app.live2d_proactive.infrastructure.task_repository import (
    create_live2d_proactive_task,
    get_latest_live2d_frequency_task,
    get_live2d_proactive_task_by_candidate,
)
from app.models.live2d_proactive_task import Live2DProactiveTask
from app.models.screen_observation_debug import ScreenObservationDebugRecord
from app.screen_observation.public import (
    get_screen_observation_analysis,
    get_screen_observation_prior_similar_streak,
)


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
    decision_ticket: str | None = None,
    frequency_resolver: FrequencyResolver,
    decision_resolver: DecisionResolver,
    trace_id_normalizer: TraceIdNormalizer,
) -> ProactiveMessageAttemptResult:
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
        return _build_replayed_attempt_result(task=existing_task)

    has_approved_preflight = _validate_preflight_ticket(
        decision_ticket,
        user_id=user_id,
        character_id=character_id,
        candidate_id=effective_candidate_id,
        source=source,
    )
    profile = await get_profile_by_character_id(db=db, character_id=character_id)
    frequency_config = frequency_resolver(
        profile.reply_strategy if profile is not None else None
    )
    latest_task = (
        None
        if has_approved_preflight
        else await get_latest_live2d_frequency_task(
            db,
            user_id=user_id,
            character_id=character_id,
        )
    )

    screen_observation: ScreenObservationDebugRecord | None = None
    if is_screen_observation_source(source) and observation_id:
        screen_observation = await get_screen_observation_analysis(
            db,
            user_id=user_id,
            observation_id=observation_id,
        )
    screen_prior_similar_streak = await get_screen_observation_prior_similar_streak(
        db,
        user_id=user_id,
        character_id=character_id,
        record=screen_observation,
    )

    now = datetime.now(timezone.utc)
    effective_trace_id = trace_id_normalizer(trace_id)
    request_id = uuid4().hex
    decision = decision_resolver(
        trigger_type=trigger_type,
        source=source,
        observation_id=observation_id,
        screen_observation=screen_observation,
        expected_character_id=character_id,
        frequency_config=None if has_approved_preflight else frequency_config,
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
        return ProactiveMessageAttemptResult(
            status="skipped",
            skip_reason=decision.reason,
            retry_after_seconds=decision.retry_after_seconds,
            next_check_after_seconds=next_check_after_seconds,
        )

    interaction_type = resolve_interaction_type(trigger_type=trigger_type, source=source)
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
        screen_observation=screen_observation,
        screen_prior_similar_streak=screen_prior_similar_streak,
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
        payload_version=LIVE2D_PROACTIVE_PAYLOAD_VERSION,
        execution_payload=serialize_proactive_batch(batch),
        max_attempts=3,
        next_retry_at=now,
    )
    await commit_or_rollback(db)
    return ProactiveMessageAttemptResult(
        task_id=request_id,
        status="queued",
        next_check_after_seconds=next_check_after_seconds,
    )


def _validate_preflight_ticket(
    ticket: str | None,
    *,
    user_id: int,
    character_id: int,
    candidate_id: str,
    source: Live2DProactiveSource,
) -> bool:
    if ticket is None:
        if source == "proactive_screen_observation":
            raise ValidationError(
                "Automatic screen observation requires a valid decision ticket",
                code="LIVE2D_PROACTIVE_DECISION_TICKET_REQUIRED",
            )
        return False
    if not validate_decision_ticket(
        ticket,
        user_id=user_id,
        character_id=character_id,
        candidate_id=candidate_id,
    ):
        raise ValidationError(
            "Live2D proactive decision ticket is invalid or expired",
            code="LIVE2D_PROACTIVE_DECISION_TICKET_INVALID",
        )
    return True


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
