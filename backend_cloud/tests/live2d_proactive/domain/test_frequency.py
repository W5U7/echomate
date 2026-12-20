from __future__ import annotations

from typing import Literal

from app.live2d_proactive.application.runtime_config import (
    resolve_live2d_proactive_frequency,
)
from app.contracts.live2d import PRESET_LIVE2D_PROACTIVE_FREQUENCY
from app.character_config.public import default_reply_strategy_for_persist


FrequencyMode = Literal["silent", "low", "medium", "high", "custom"]


def make_frequency(mode: FrequencyMode) -> dict[str, object]:
    interval_minutes, probability = PRESET_LIVE2D_PROACTIVE_FREQUENCY[mode]
    return {
        "mode": mode,
        "interval_minutes": interval_minutes,
        "probability": probability,
    }


def make_reply_strategy(
    *,
    frequency: dict[str, object] | None = None,
) -> dict[str, object]:
    strategy = default_reply_strategy_for_persist()
    live2d = strategy["live2d"]
    assert isinstance(live2d, dict)
    if frequency is not None:
        live2d["proactive_frequency"] = frequency
    return strategy


def test_resolve_live2d_proactive_frequency_presets() -> None:
    low = resolve_live2d_proactive_frequency(make_reply_strategy(frequency=make_frequency("low")))
    medium = resolve_live2d_proactive_frequency(
        make_reply_strategy(frequency=make_frequency("medium"))
    )
    high = resolve_live2d_proactive_frequency(make_reply_strategy(frequency=make_frequency("high")))
    silent = resolve_live2d_proactive_frequency(
        make_reply_strategy(frequency=make_frequency("silent"))
    )

    assert (low.interval_minutes, low.probability) == (60, 80)
    assert (medium.interval_minutes, medium.probability) == (30, 80)
    assert (high.interval_minutes, high.probability) == (10, 80)
    assert (silent.enabled, silent.probability) == (False, 0)


def test_resolve_live2d_proactive_frequency_preserves_custom_values() -> None:
    config = resolve_live2d_proactive_frequency(
        make_reply_strategy(
            frequency={
                "mode": "custom",
                "interval_minutes": 5,
                "probability": 40,
            }
        )
    )

    assert (config.mode, config.interval_minutes, config.probability) == ("custom", 5, 40)
