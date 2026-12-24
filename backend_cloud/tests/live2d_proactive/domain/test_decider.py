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


def test_species_circadian_probability_modulation_and_companion_bond_backward_compat(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import statistics

    from app.contracts.species import (
        is_species_late_night_react_only_watch,
        resolve_species_circadian_probability_multiplier,
    )
    from app.live2d_proactive.domain.policy_state import (
        is_companion_sulking,
        normalize_policy_state,
        update_companion_bond,
    )

    # 1. Circadian differentiation across 24 hours (METRIC-E5):
    #    cat afternoon nap 0.6 & late-night nocturnal boost 1.25; dog morning boost 1.25 / night 0.55; slime flat std=0
    cat_afternoon = resolve_species_circadian_probability_multiplier("pixel-cat", 14)
    cat_late_night = resolve_species_circadian_probability_multiplier("pixel-cat", 23)
    cat_after_midnight = resolve_species_circadian_probability_multiplier("pixel-cat", 2)
    cat_post_window = resolve_species_circadian_probability_multiplier("pixel-cat", 3)
    dog_morning = resolve_species_circadian_probability_multiplier("pixel-dog", 8)
    dog_night = resolve_species_circadian_probability_multiplier("pixel-dog", 23)
    slime_all_hours = [resolve_species_circadian_probability_multiplier("pixel-slime", h) for h in range(24)]

    assert cat_afternoon == 0.6
    assert cat_late_night == 1.25
    assert cat_after_midnight == 1.25
    assert cat_post_window == 1.0
    assert dog_morning == 1.25
    assert dog_night == 0.55
    assert cat_late_night > dog_night
    assert statistics.pstdev(slime_all_hours) == 0.0
    assert is_species_late_night_react_only_watch("pixel-cat", 23) is True
    assert is_species_late_night_react_only_watch("pixel-cat", 2) is True
    assert is_species_late_night_react_only_watch("pixel-cat", 5) is False
    assert is_species_late_night_react_only_watch("pixel-dog", 23) is False
    assert is_species_late_night_react_only_watch("pixel-slime", 1) is True

    # Roll = 55%: cat at 14:00 (UTC+8, base prob 80 * 0.6 = 48) misses; dog at 08:00 (80 * 1.25 = 100) passes
    monkeypatch.setattr(policies_module.random, "random", lambda: 0.55)
    afternoon_utc = datetime(2026, 7, 11, 6, 0, tzinfo=timezone.utc)  # 14:00 UTC+8
    morning_utc = datetime(2026, 7, 11, 0, 0, tzinfo=timezone.utc)  # 08:00 UTC+8
    late_night_utc = datetime(2026, 7, 11, 15, 30, tzinfo=timezone.utc)  # 23:30 UTC+8
    cat_cfg = Live2DProactiveFrequencyConfig(mode="medium", interval_minutes=30, probability=80, model_id="pixel-cat")
    dog_cfg = Live2DProactiveFrequencyConfig(mode="medium", interval_minutes=30, probability=80, model_id="pixel-dog")
    assert Live2DProactiveDecider().decide(
        trigger_type="schedule", source="system_nudge", frequency_config=cat_cfg, now=afternoon_utc
    ).reason == "probability_missed"
    assert Live2DProactiveDecider().decide(
        trigger_type="schedule", source="system_nudge", frequency_config=dog_cfg, now=morning_utc
    ).should_enqueue is True

    # Late-night effective probability reflects nocturnal cat (60 * 1.25 = 75.0) vs sleepy dog (60 * 0.55 = 33.0)
    cat_night_cfg = Live2DProactiveFrequencyConfig(
        mode="medium", interval_minutes=30, probability=60, model_id="pixel-cat", quiet_hours_enabled=False
    )
    dog_night_cfg = Live2DProactiveFrequencyConfig(
        mode="medium", interval_minutes=30, probability=60, model_id="pixel-dog", quiet_hours_enabled=False
    )
    assert Live2DProactiveDecider.resolve_effective_probability(
        frequency_config=cat_night_cfg, checked_at=late_night_utc
    ) == 75.0
    assert Live2DProactiveDecider.resolve_effective_probability(
        frequency_config=dog_night_cfg, checked_at=late_night_utc
    ) == 33.0
    # When quiet_hours_enabled=True, pixel-cat scheduled text proactive is STILL blocked at 23:30 UTC+8 (no late-night bubble leak)
    cat_night_quiet_cfg = Live2DProactiveFrequencyConfig(
        mode="medium",
        interval_minutes=30,
        probability=100,
        model_id="pixel-cat",
        quiet_hours_enabled=True,
        quiet_hours_start_hour=23,
        quiet_hours_end_hour=8,
        quiet_hours_timezone_offset_minutes=480,
    )
    quiet_cat_decision = Live2DProactiveDecider().decide(
        trigger_type="schedule",
        source="system_nudge",
        frequency_config=cat_night_quiet_cfg,
        now=late_night_utc,
    )
    assert not quiet_cat_decision.should_enqueue
    assert quiet_cat_decision.reason == "quiet_hours"

    # 2. Backward-compatible JSONB companion_bond defaults + sulking expiry & thaw
    legacy_raw = {"effective_interval_seconds": 1800, "consecutive_ignores": 0}
    normalized = normalize_policy_state(legacy_raw, base_interval_seconds=1800, now=NOW)
    assert normalized["companion_bond"] == {
        "pet_affinity": 0.2,
        "play_count": 0,
        "bounce_count": 0,
        "mood_stance": "neutral",
        "cool_down_until": None,
        "last_interaction_kind": None,
        "last_interaction_at": None,
    }
    assert is_companion_sulking(normalized, now=NOW) is False

    sulking = update_companion_bond(
        normalized,
        base_interval_seconds=1800,
        pet_affinity=0.15,
        mood_stance="sulking",
        cool_down_seconds=30,
        interaction_kind="cat_sulking_entered",
        now=NOW,
    )
    assert is_companion_sulking(sulking, now=NOW + timedelta(seconds=10)) is True
    assert is_companion_sulking(sulking, now=NOW + timedelta(seconds=31)) is False

    thawed = update_companion_bond(
        sulking,
        base_interval_seconds=1800,
        pet_affinity=0.45,
        clear_cooldown=True,
        interaction_kind="cat_sulking_thawed",
        now=NOW + timedelta(seconds=5),
    )
    assert is_companion_sulking(thawed, now=NOW + timedelta(seconds=6)) is False
    assert thawed["companion_bond"]["mood_stance"] == "soothed"  # type: ignore[index]

    # Expired sulking automatically normalizes back to neutral and clears cool_down_until
    expired_norm = normalize_policy_state(
        sulking,
        base_interval_seconds=1800,
        default_daily_bubble_budget=18,
        now=NOW + timedelta(seconds=60),
    )
    assert expired_norm["companion_bond"]["mood_stance"] == "neutral"  # type: ignore[index]
    assert expired_norm["companion_bond"]["cool_down_until"] is None  # type: ignore[index]
    # Built-in species budget (24) cleanly migrates when switching to pixel-cat (18) or pixel-dog (28)
    assert expired_norm["daily_bubble_budget"] == 18
    dog_migrated = normalize_policy_state(
        expired_norm,
        base_interval_seconds=1800,
        default_daily_bubble_budget=28,
        now=NOW + timedelta(seconds=60),
    )
    assert dog_migrated["daily_bubble_budget"] == 28
    # Explicit non-standard custom budget (e.g. 5) is preserved
    custom_budget = normalize_policy_state(
        {"daily_bubble_budget": 5},
        base_interval_seconds=1800,
        default_daily_bubble_budget=18,
        now=NOW,
    )
    assert custom_budget["daily_bubble_budget"] == 5
