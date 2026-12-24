"""Runtime adapters for Live2D proactive-message character configuration."""

from __future__ import annotations

from app.character_config.public import validate_reply_strategy_for_runtime
from app.contracts.live2d import normalize_live2d_model_id
from app.live2d_proactive.contracts import Live2DProactiveFrequencyConfig


def resolve_live2d_proactive_frequency(
    reply_strategy: object | None,
) -> Live2DProactiveFrequencyConfig:
    """Adapt persisted character configuration to the domain frequency, quiet-hours, and screen-observation contract."""
    live2d = validate_reply_strategy_for_runtime(reply_strategy).live2d
    config = live2d.proactive_frequency
    quiet_hours = live2d.quiet_hours
    screen_observation = live2d.proactive_screen_observation
    return Live2DProactiveFrequencyConfig(
        mode=config.mode,
        interval_minutes=config.interval_minutes,
        probability=config.probability,
        quiet_hours_enabled=quiet_hours.enabled,
        quiet_hours_start_hour=quiet_hours.start_hour,
        quiet_hours_end_hour=quiet_hours.end_hour,
        quiet_hours_timezone_offset_minutes=quiet_hours.timezone_offset_minutes,
        screen_observation_enabled=screen_observation.enabled,
        model_id=normalize_live2d_model_id(live2d.model_id),
    )


def resolve_live2d_proactive_screen_observation_enabled(
    reply_strategy: object | None,
) -> bool:
    """Resolve whether per-character proactive screen observation is enabled."""
    return validate_reply_strategy_for_runtime(
        reply_strategy
    ).live2d.proactive_screen_observation.enabled


__all__ = [
    "resolve_live2d_proactive_frequency",
    "resolve_live2d_proactive_screen_observation_enabled",
]
