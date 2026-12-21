from __future__ import annotations

from app.character_config.public import default_reply_strategy_for_persist
from app.live2d_proactive.application.runtime_config import (
    resolve_live2d_proactive_frequency,
    resolve_live2d_proactive_screen_observation_enabled,
)


def test_resolve_live2d_proactive_screen_observation_enabled_flag() -> None:
    default_strategy = default_reply_strategy_for_persist()
    default_cfg = resolve_live2d_proactive_frequency(default_strategy)
    assert default_cfg.screen_observation_enabled is False
    assert resolve_live2d_proactive_screen_observation_enabled(default_strategy) is False

    enabled_strategy = default_reply_strategy_for_persist()
    enabled_strategy["live2d"]["proactive_screen_observation"] = {"enabled": True}  # type: ignore[index]
    enabled_cfg = resolve_live2d_proactive_frequency(enabled_strategy)
    assert enabled_cfg.screen_observation_enabled is True
    assert resolve_live2d_proactive_screen_observation_enabled(enabled_strategy) is True
