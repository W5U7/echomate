from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.core.errors import ValidationError
from app.live2d_proactive.application import generation_enqueue
from app.live2d_proactive.contracts import Live2DProactiveFrequencyConfig


def frequency(_strategy: object) -> Live2DProactiveFrequencyConfig:
    return Live2DProactiveFrequencyConfig("custom", 10, 80)


def conversation() -> SimpleNamespace:
    return SimpleNamespace(
        id=4,
        user_id=2,
        character_id=3,
        channel="live2d",
        last_message_content=None,
        last_message_at=None,
    )


def arrange(monkeypatch: pytest.MonkeyPatch, *, existing: object | None = None) -> dict[str, object]:
    calls: dict[str, object] = {}

    async def prepare(**_kwargs: object) -> object:
        return conversation()

    async def get_existing(*_args: object, **_kwargs: object) -> object | None:
        return existing

    async def profile(**_kwargs: object) -> object:
        return SimpleNamespace(reply_strategy={})

    async def latest(*_args: object, **_kwargs: object) -> None:
        calls["latest"] = True
        return None

    async def observation(*_args: object, **_kwargs: object) -> object:
        return SimpleNamespace(
            character_id=3,
            status="success",
            summary="The editor is open",
            activity="coding",
            confidence=90,
            should_comment=True,
            suggested_topic="Ask about progress",
            change_level="initial",
            change_summary=None,
            reference_observation_id=None,
            similar_streak=0,
        )

    async def prior(*_args: object, **_kwargs: object) -> int:
        return 0

    async def create(*_args: object, **kwargs: object) -> object:
        calls["create"] = kwargs
        return SimpleNamespace(**kwargs)

    async def commit(_db: object) -> None:
        calls["commit"] = True

    monkeypatch.setattr(generation_enqueue, "prepare_live2d_proactive_conversation", prepare)
    monkeypatch.setattr(generation_enqueue, "get_live2d_proactive_task_by_candidate", get_existing)
    monkeypatch.setattr(generation_enqueue, "get_profile_by_character_id", profile)
    monkeypatch.setattr(generation_enqueue, "get_latest_live2d_frequency_task", latest)
    monkeypatch.setattr(generation_enqueue, "get_screen_observation_analysis", observation)
    monkeypatch.setattr(generation_enqueue, "get_screen_observation_prior_similar_streak", prior)
    monkeypatch.setattr(generation_enqueue, "create_live2d_proactive_task", create)
    monkeypatch.setattr(generation_enqueue, "commit_or_rollback", commit)
    return calls


@pytest.mark.asyncio
async def test_skipped_decision_creates_no_task(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = arrange(monkeypatch)
    decision = SimpleNamespace(should_enqueue=False, reason="probability_missed", retry_after_seconds=None)

    result = await generation_enqueue.enqueue_live2d_proactive_message(
        db=object(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="candidate-1",
        topic=None,
        trace_id="trace-1",
        frequency_resolver=frequency,
        decision_resolver=lambda **_kwargs: decision,
        trace_id_normalizer=lambda value: str(value),
    )

    assert result.status == "skipped"
    assert "create" not in calls
    assert "commit" not in calls


@pytest.mark.asyncio
async def test_queued_decision_creates_exactly_one_durable_task(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = arrange(monkeypatch)
    decision = SimpleNamespace(should_enqueue=True, reason="allowed", retry_after_seconds=None)

    result = await generation_enqueue.enqueue_live2d_proactive_message(
        db=object(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="candidate-1",
        topic=None,
        trace_id="trace-1",
        frequency_resolver=frequency,
        decision_resolver=lambda **_kwargs: decision,
        trace_id_normalizer=lambda value: str(value),
    )

    created = calls["create"]
    assert isinstance(created, dict)
    assert result.status == "queued"
    assert result.task_id == created["task_id"]
    assert created["execution_payload"]["payload_version"] == 1  # type: ignore[index]
    assert calls["commit"] is True


@pytest.mark.asyncio
async def test_screen_followup_requires_a_valid_decision_ticket(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    arrange(monkeypatch)
    with pytest.raises(ValidationError) as exc:
        await generation_enqueue.enqueue_live2d_proactive_message(
            db=object(),  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
            candidate_id="candidate-1",
            topic=None,
            trace_id="trace-1",
            trigger_type="screen",
            source="proactive_screen_observation",
            observation_id="obs-1",
            frequency_resolver=frequency,
            decision_resolver=lambda **_kwargs: None,
            trace_id_normalizer=lambda value: str(value),
        )

    assert exc.value.code == "LIVE2D_PROACTIVE_DECISION_TICKET_REQUIRED"


@pytest.mark.asyncio
async def test_approved_screen_followup_bypasses_a_second_frequency_attempt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = arrange(monkeypatch)
    monkeypatch.setattr(generation_enqueue, "validate_decision_ticket", lambda *_args, **_kwargs: True)
    seen: dict[str, object] = {}

    def decide(**kwargs: object) -> object:
        seen.update(kwargs)
        return SimpleNamespace(should_enqueue=True, reason="allowed", retry_after_seconds=None)

    result = await generation_enqueue.enqueue_live2d_proactive_message(
        db=object(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="candidate-1",
        topic=None,
        trace_id="trace-1",
        trigger_type="screen",
        source="proactive_screen_observation",
        observation_id="obs-1",
        decision_ticket="signed-ticket",
        frequency_resolver=frequency,
        decision_resolver=decide,
        trace_id_normalizer=lambda value: str(value),
    )

    assert result.status == "queued"
    assert seen["frequency_config"] is None
    assert "latest" not in calls
    assert calls["create"]["observation_id"] == "obs-1"  # type: ignore[index]


@pytest.mark.asyncio
async def test_candidate_replay_returns_the_existing_task_without_new_state(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    existing = SimpleNamespace(
        candidate_id="candidate-1",
        task_id="task-1",
        trace_id="trace-1",
        source="system_nudge",
        trigger_type="schedule",
        observation_id=None,
    )
    calls = arrange(monkeypatch, existing=existing)

    result = await generation_enqueue.enqueue_live2d_proactive_message(
        db=object(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="candidate-1",
        topic=None,
        trace_id=None,
        frequency_resolver=frequency,
        decision_resolver=lambda **_kwargs: None,
        trace_id_normalizer=lambda value: str(value),
    )

    assert result.task_id == "task-1"
    assert "create" not in calls
