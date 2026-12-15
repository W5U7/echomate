"""Stateless screenshot preflight for Live2D proactive messages."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from app.crud.character import get_owned_character, get_profile_by_character_id
from app.live2d_proactive.application.decision_support import normalize_candidate_id
from app.live2d_proactive.domain.policies import resolve_next_check_after_seconds
from app.live2d_proactive.application.decision_ticket import issue_decision_ticket
from app.live2d_proactive.application.results import ProactiveMessagePreflightResult
from app.live2d_proactive.contracts import DecisionResolver, FrequencyResolver
from app.live2d_proactive.infrastructure.task_repository import (
    get_latest_live2d_frequency_task,
)


async def preflight_live2d_proactive_message(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    candidate_id: str | None = None,
    frequency_resolver: FrequencyResolver,
    decision_resolver: DecisionResolver,
) -> ProactiveMessagePreflightResult:
    """Evaluate cooldown/probability and return a five-minute signed decision ticket."""
    await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    effective_candidate_id = normalize_candidate_id(candidate_id)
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
    decision = decision_resolver(
        trigger_type="schedule",
        source="system_nudge",
        observation_id=None,
        screen_observation=None,
        expected_character_id=character_id,
        frequency_config=frequency_config,
        last_frequency_attempt_at=latest_task.created_at if latest_task else None,
        now=now,
    )
    return ProactiveMessagePreflightResult(
        candidate_id=effective_candidate_id,
        status="ready" if decision.should_enqueue else "skipped",
        decision_ticket=(
            issue_decision_ticket(
                user_id=user_id,
                character_id=character_id,
                candidate_id=effective_candidate_id,
                now=now,
            )
            if decision.should_enqueue
            else None
        ),
        skip_reason=None if decision.should_enqueue else decision.reason,
        retry_after_seconds=decision.retry_after_seconds,
        next_check_after_seconds=resolve_next_check_after_seconds(
            decision=decision,
            frequency_config=frequency_config,
            trigger_type="schedule",
            source="system_nudge",
        ),
    )


__all__ = ["preflight_live2d_proactive_message"]
