from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.core.errors import ValidationError
from app.live2d_proactive.application import preflight
from app.live2d_proactive.application.decision_ticket import validate_decision_ticket
from app.live2d_proactive.contracts import Live2DProactiveFrequencyConfig


def frequency(_strategy: object) -> Live2DProactiveFrequencyConfig:
    return Live2DProactiveFrequencyConfig("custom", 10, 80)


def arrange(monkeypatch: pytest.MonkeyPatch, *, latest: object | None = None) -> None:
    async def owned(**_kwargs: object) -> object:
        return object()

    async def profile(**_kwargs: object) -> object:
        return SimpleNamespace(reply_strategy={})

    async def latest_task(*_args: object, **_kwargs: object) -> object | None:
        return latest

    monkeypatch.setattr(preflight, "get_owned_character", owned)
    monkeypatch.setattr(preflight, "get_profile_by_character_id", profile)
    monkeypatch.setattr(preflight, "get_latest_live2d_frequency_task", latest_task)


@pytest.mark.asyncio
async def test_ready_preflight_returns_a_short_lived_bound_ticket(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    arrange(monkeypatch)
    decision = SimpleNamespace(should_enqueue=True, reason="allowed", retry_after_seconds=None)

    result = await preflight.preflight_live2d_proactive_message(
        db=object(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="candidate-1",
        frequency_resolver=frequency,
        decision_resolver=lambda **_kwargs: decision,
    )

    assert result.status == "ready"
    assert result.decision_ticket is not None
    assert validate_decision_ticket(
        result.decision_ticket,
        user_id=2,
        character_id=3,
        candidate_id="candidate-1",
    )


@pytest.mark.asyncio
async def test_skipped_preflight_creates_no_persisted_state_or_ticket(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    arrange(monkeypatch)
    decision = SimpleNamespace(
        should_enqueue=False,
        reason="frequency_cooldown",
        retry_after_seconds=30,
    )

    result = await preflight.preflight_live2d_proactive_message(
        db=object(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="candidate-1",
        frequency_resolver=frequency,
        decision_resolver=lambda **_kwargs: decision,
    )

    assert result.status == "skipped"
    assert result.decision_ticket is None
    assert result.skip_reason == "frequency_cooldown"
    assert result.retry_after_seconds == 30


@pytest.mark.asyncio
async def test_preflight_uses_latest_accepted_task_for_cooldown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created_at = datetime(2026, 1, 1, tzinfo=timezone.utc)
    arrange(monkeypatch, latest=SimpleNamespace(created_at=created_at))
    seen: dict[str, object] = {}

    def decide(**kwargs: object) -> object:
        seen.update(kwargs)
        return SimpleNamespace(should_enqueue=False, reason="frequency_cooldown", retry_after_seconds=1)

    await preflight.preflight_live2d_proactive_message(
        db=object(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="candidate-1",
        frequency_resolver=frequency,
        decision_resolver=decide,
    )

    assert seen["last_frequency_attempt_at"] == created_at


@pytest.mark.asyncio
async def test_preflight_rejects_an_invalid_candidate_before_decision(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    arrange(monkeypatch)
    with pytest.raises(ValidationError):
        await preflight.preflight_live2d_proactive_message(
            db=object(),  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
            candidate_id="candidate with spaces",
            frequency_resolver=frequency,
            decision_resolver=lambda **_kwargs: None,
        )
