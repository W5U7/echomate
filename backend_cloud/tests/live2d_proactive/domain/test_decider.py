"""Pure frequency, probability, cooldown, and screen-gate decisions."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.live2d_proactive.contracts import Live2DProactiveFrequencyConfig
from app.live2d_proactive.domain import policies as policies_module
from app.live2d_proactive.domain.policies import Live2DProactiveDecider


NOW = datetime(2026, 7, 11, 11, 0, tzinfo=timezone.utc)


def make_observation(
    *,
    character_id: int = 7,
    status: str = "success",
    summary: str | None = "The user is reading documentation.",
    activity: str | None = "reading",
    confidence: int | None = 80,
    should_comment: bool | None = True,
) -> SimpleNamespace:
    return SimpleNamespace(
        character_id=character_id,
        status=status,
        summary=summary,
        activity=activity,
        confidence=confidence,
        should_comment=should_comment,
    )


def test_silent_mode_rejects_periodic_attempt_without_counting_or_random_roll(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def unexpected_random() -> float:
        raise AssertionError("silent mode must not consume a probability roll")

    monkeypatch.setattr(policies_module.random, "random", unexpected_random)
    config = Live2DProactiveFrequencyConfig(
        mode="silent",
        interval_minutes=30,
        probability=0,
    )
    decision = Live2DProactiveDecider().decide(
        trigger_type="schedule",
        source="system_nudge",
        observation_id=None,
        screen_observation=None,
        frequency_config=config,
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == "proactive_silent"
    assert decision.retry_after_seconds is None


def test_cooldown_returns_remaining_seconds_without_probability_roll(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def unexpected_random() -> float:
        raise AssertionError("cooldown must not consume a probability roll")

    monkeypatch.setattr(policies_module.random, "random", unexpected_random)
    config = Live2DProactiveFrequencyConfig(
        mode="custom",
        interval_minutes=2,
        probability=100,
    )
    decision = Live2DProactiveDecider().decide(
        trigger_type="schedule",
        source="system_nudge",
        observation_id=None,
        screen_observation=None,
        frequency_config=config,
        last_frequency_attempt_at=NOW - timedelta(seconds=90),
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == "frequency_cooldown"
    assert decision.retry_after_seconds == 30


def test_exact_cooldown_boundary_is_allowed_and_counted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(policies_module.random, "random", lambda: 0.5)
    config = Live2DProactiveFrequencyConfig(
        mode="custom",
        interval_minutes=2,
        probability=100,
    )
    decision = Live2DProactiveDecider().decide(
        trigger_type="schedule",
        source="system_nudge",
        observation_id=None,
        screen_observation=None,
        frequency_config=config,
        last_frequency_attempt_at=NOW - timedelta(seconds=120),
        now=NOW,
    )

    assert decision.should_enqueue
    assert decision.reason == "allowed"


def test_probability_roll_equal_to_probability_is_a_miss(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(policies_module.random, "random", lambda: 0.8)
    config = Live2DProactiveFrequencyConfig(
        mode="medium",
        interval_minutes=30,
        probability=80,
    )
    decision = Live2DProactiveDecider().decide(
        trigger_type="schedule",
        source="system_nudge",
        observation_id=None,
        screen_observation=None,
        frequency_config=config,
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == "probability_missed"


def test_screen_trigger_requires_a_screen_observation_source() -> None:
    decision = Live2DProactiveDecider().decide(
        trigger_type="screen",
        source="system_nudge",
        observation_id="observation-1",
        screen_observation=make_observation(),
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == "screen_source_mismatch"


def test_screen_source_requires_an_observation_id() -> None:
    decision = Live2DProactiveDecider().decide(
        trigger_type="screen",
        source="proactive_screen_observation",
        observation_id=None,
        screen_observation=make_observation(),
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == "missing_observation_id"


def test_screen_gate_rejects_a_missing_observation_record() -> None:
    decision = Live2DProactiveDecider().decide(
        trigger_type="screen",
        source="proactive_screen_observation",
        observation_id="observation-1",
        screen_observation=None,
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == "screen_observation_not_found"


def test_screen_gate_rejects_a_character_mismatch() -> None:
    decision = Live2DProactiveDecider().decide(
        trigger_type="screen",
        source="proactive_screen_observation",
        observation_id="observation-1",
        screen_observation=make_observation(character_id=7),
        expected_character_id=8,
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == "screen_observation_character_mismatch"


def test_screen_gate_rejects_a_non_successful_observation() -> None:
    decision = Live2DProactiveDecider().decide(
        trigger_type="screen",
        source="proactive_screen_observation",
        observation_id="observation-1",
        screen_observation=make_observation(status="failed"),
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == "screen_observation_not_success"


def test_screen_gate_rejects_empty_context() -> None:
    decision = Live2DProactiveDecider().decide(
        trigger_type="screen",
        source="proactive_screen_observation",
        observation_id="observation-1",
        screen_observation=make_observation(summary="  ", activity=None),
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == "screen_observation_context_empty"


def test_screen_gate_accepts_server_approved_context_and_bypasses_frequency() -> None:
    silent = Live2DProactiveFrequencyConfig(
        mode="silent",
        interval_minutes=30,
        probability=0,
    )
    decision = Live2DProactiveDecider().decide(
        trigger_type="screen",
        source="proactive_screen_observation",
        observation_id="observation-1",
        screen_observation=make_observation(summary="context", activity=None, confidence=0),
        expected_character_id=7,
        frequency_config=silent,
        now=NOW,
    )

    assert decision.should_enqueue
    assert decision.reason == "allowed"


@pytest.mark.parametrize(
    ("should_comment", "expected_reason"),
    (
        (False, "screen_change_not_actionable"),
        (None, "screen_observation_decision_missing"),
    ),
)
def test_automatic_screen_gate_requires_an_explicit_server_approval(
    should_comment: bool | None,
    expected_reason: str,
) -> None:
    decision = Live2DProactiveDecider().decide(
        trigger_type="screen",
        source="proactive_screen_observation",
        observation_id="observation-1",
        screen_observation=make_observation(should_comment=should_comment),
        expected_character_id=7,
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == expected_reason


def test_manual_trigger_cannot_disguise_the_automatic_screen_source() -> None:
    decision = Live2DProactiveDecider().decide(
        trigger_type="manual",
        source="proactive_screen_observation",
        observation_id="observation-1",
        screen_observation=make_observation(should_comment=False),
        expected_character_id=7,
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == "screen_change_not_actionable"


def test_manual_trigger_bypasses_screen_and_frequency_gates() -> None:
    silent = Live2DProactiveFrequencyConfig(
        mode="silent",
        interval_minutes=30,
        probability=0,
    )
    decision = Live2DProactiveDecider().decide(
        trigger_type="manual",
        source="system_nudge",
        observation_id=None,
        screen_observation=None,
        frequency_config=silent,
        now=NOW,
    )

    assert decision.should_enqueue


def test_quiet_hours_blocks_overnight_automatic_attempts_with_remaining_seconds(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def unexpected_random() -> float:
        raise AssertionError("quiet hours must not consume a probability roll")

    monkeypatch.setattr(policies_module.random, "random", unexpected_random)
    config = Live2DProactiveFrequencyConfig(
        mode="high",
        interval_minutes=10,
        probability=100,
        quiet_hours_enabled=True,
        quiet_hours_start_hour=23,
        quiet_hours_end_hour=8,
        quiet_hours_timezone_offset_minutes=480,
    )
    # 2026-07-11 15:30 UTC == 2026-07-11 23:30 UTC+8 -> 8.5 hours until 08:00 next morning
    late_night_utc = datetime(2026, 7, 11, 15, 30, tzinfo=timezone.utc)
    decision = Live2DProactiveDecider().decide(
        trigger_type="schedule",
        source="system_nudge",
        observation_id=None,
        screen_observation=None,
        frequency_config=config,
        now=late_night_utc,
    )

    assert not decision.should_enqueue
    assert decision.reason == "quiet_hours"
    assert decision.retry_after_seconds == 8 * 3600 + 30 * 60


def test_quiet_hours_allows_outside_window_and_manual_triggers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(policies_module.random, "random", lambda: 0.1)
    config = Live2DProactiveFrequencyConfig(
        mode="high",
        interval_minutes=10,
        probability=80,
        quiet_hours_enabled=True,
        quiet_hours_start_hour=23,
        quiet_hours_end_hour=8,
        quiet_hours_timezone_offset_minutes=480,
    )
    # 2026-07-11 02:00 UTC == 10:00 UTC+8 (outside quiet hours)
    daytime_utc = datetime(2026, 7, 11, 2, 0, tzinfo=timezone.utc)
    allowed = Live2DProactiveDecider().decide(
        trigger_type="schedule",
        source="system_nudge",
        observation_id=None,
        screen_observation=None,
        frequency_config=config,
        now=daytime_utc,
    )
    assert allowed.should_enqueue

    # Manual trigger still bypasses quiet hours even at 23:30 UTC+8
    late_night_utc = datetime(2026, 7, 11, 15, 30, tzinfo=timezone.utc)
    manual = Live2DProactiveDecider().decide(
        trigger_type="manual",
        source="system_nudge",
        observation_id=None,
        screen_observation=None,
        frequency_config=config,
        now=late_night_utc,
    )
    assert manual.should_enqueue
