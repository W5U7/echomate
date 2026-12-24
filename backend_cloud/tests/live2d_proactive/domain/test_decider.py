"""Pure frequency, probability, cooldown, and quiet-hours decisions."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app.live2d_proactive.contracts import Live2DProactiveFrequencyConfig
from app.live2d_proactive.domain import policies as policies_module
from app.live2d_proactive.domain.policies import Live2DProactiveDecider


NOW = datetime(2026, 7, 11, 11, 0, tzinfo=timezone.utc)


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
        frequency_config=config,
        now=NOW,
    )

    assert not decision.should_enqueue
    assert decision.reason == "probability_missed"


def test_manual_trigger_bypasses_frequency_gates() -> None:
    silent = Live2DProactiveFrequencyConfig(
        mode="silent",
        interval_minutes=30,
        probability=0,
    )
    decision = Live2DProactiveDecider().decide(
        trigger_type="manual",
        source="system_nudge",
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
    late_night_utc = datetime(2026, 7, 11, 15, 30, tzinfo=timezone.utc)
    decision = Live2DProactiveDecider().decide(
        trigger_type="schedule",
        source="system_nudge",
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
    daytime_utc = datetime(2026, 7, 11, 2, 0, tzinfo=timezone.utc)
    allowed = Live2DProactiveDecider().decide(
        trigger_type="schedule",
        source="system_nudge",
        frequency_config=config,
        now=daytime_utc,
    )
    assert allowed.should_enqueue

    late_night_utc = datetime(2026, 7, 11, 15, 30, tzinfo=timezone.utc)
    manual = Live2DProactiveDecider().decide(
        trigger_type="manual",
        source="system_nudge",
        frequency_config=config,
        now=late_night_utc,
    )
    assert manual.should_enqueue


def test_decider_and_next_check_enforce_effective_interval_aimd_backoff(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.live2d_proactive.domain.policies import resolve_next_check_after_seconds

    monkeypatch.setattr(policies_module.random, "random", lambda: 0.1)
    config = Live2DProactiveFrequencyConfig(
        mode="high",
        interval_minutes=10,
        probability=100,
    )
    # 3 consecutive ignores -> base 600s * 2^3 = 4800s effective interval
    backed_off = Live2DProactiveDecider().decide(
        trigger_type="schedule",
        source="system_nudge",
        frequency_config=config,
        last_frequency_attempt_at=NOW - timedelta(seconds=1200),
        effective_interval_seconds=4800,
        now=NOW,
    )
    assert not backed_off.should_enqueue
    assert backed_off.reason == "frequency_cooldown"
    assert backed_off.retry_after_seconds == 3600
    assert (
        resolve_next_check_after_seconds(
            decision=backed_off,
            frequency_config=config,
            trigger_type="schedule",
            source="system_nudge",
            effective_interval_seconds=4800,
        )
        == 3600
    )

    allowed = Live2DProactiveDecider().decide(
        trigger_type="schedule",
        source="system_nudge",
        frequency_config=config,
        last_frequency_attempt_at=NOW - timedelta(seconds=4800),
        effective_interval_seconds=4800,
        now=NOW,
    )
    assert allowed.should_enqueue
    assert (
        resolve_next_check_after_seconds(
            decision=allowed,
            frequency_config=config,
            trigger_type="schedule",
            source="system_nudge",
            effective_interval_seconds=4800,
        )
        == 4800
    )
