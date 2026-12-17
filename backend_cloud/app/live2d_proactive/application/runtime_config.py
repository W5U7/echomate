"""Runtime adapters for Live2D proactive-message character configuration."""

from __future__ import annotations

from app.character_config.public import validate_reply_strategy_for_runtime
from app.live2d_proactive.contracts import Live2DProactiveFrequencyConfig


def resolve_live2d_proactive_frequency(
    reply_strategy: object | None,
) -> Live2DProactiveFrequencyConfig:
    """Adapt persisted character configuration to the domain frequency and quiet-hours contract."""
    live2d = validate_reply_strategy_for_runtime(reply_strategy).live2d
    config = live2d.proactive_frequency
    quiet_hours = live2d.quiet_hours
    return Live2DProactiveFrequencyConfig(
        mode=config.mode,
        interval_minutes=config.interval_minutes,
        probability=config.probability,
        quiet_hours_enabled=quiet_hours.enabled,
        quiet_hours_start_hour=quiet_hours.start_hour,
        quiet_hours_end_hour=quiet_hours.end_hour,
        quiet_hours_timezone_offset_minutes=quiet_hours.timezone_offset_minutes,
    )


__all__ = [
    "resolve_live2d_proactive_frequency",
]
