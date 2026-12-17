"""Keep persisted character defaults aligned with the Live2D proactive contract."""

from __future__ import annotations

from app.character_config.public import default_reply_strategy_for_persist
from app.live2d_proactive.domain.policies import (
    DEFAULT_LIVE2D_MODEL_ID,
    default_live2d_proactive_frequency_for_persist,
    default_live2d_proactive_quiet_hours_for_persist,
    default_live2d_proactive_screen_observation_for_persist,
)


def test_character_reply_strategy_uses_live2d_proactive_defaults() -> None:
    strategy = default_reply_strategy_for_persist()
    live2d = strategy["live2d"]

    assert live2d == {
        "model_id": DEFAULT_LIVE2D_MODEL_ID,
        "proactive_frequency": default_live2d_proactive_frequency_for_persist(),
        "proactive_screen_observation": (
            default_live2d_proactive_screen_observation_for_persist()
        ),
        "quiet_hours": default_live2d_proactive_quiet_hours_for_persist(),
    }
