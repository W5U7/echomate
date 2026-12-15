"""Runtime adapters for Live2D proactive-message character configuration."""

from __future__ import annotations

from app.character_config.public import validate_reply_strategy_for_runtime
from app.live2d_proactive.contracts import Live2DProactiveFrequencyConfig


def resolve_live2d_proactive_frequency(
    reply_strategy: object | None,
) -> Live2DProactiveFrequencyConfig:
    """Adapt persisted character configuration to the domain frequency contract."""
    config = validate_reply_strategy_for_runtime(reply_strategy).live2d.proactive_frequency
    return Live2DProactiveFrequencyConfig(
        mode=config.mode,
        interval_minutes=config.interval_minutes,
        probability=config.probability,
    )


__all__ = [
    "resolve_live2d_proactive_frequency",
]
