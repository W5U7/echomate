from __future__ import annotations

import pytest

from app.character_config import public as character_config
from app.core.errors import ValidationError
from app.schemas.character_model import ReplyStrategyConfig


def make_reply_strategy() -> dict[str, object]:
    return {
        "merge": {"window_seconds": 10},
        "chunk_timing": {
            "seconds_per_char": 0.3,
            "min_delay_seconds": 0.2,
            "max_delay_seconds": 4.0,
        },
        "live2d": {
            "model_id": "pixel-cat",
            "proactive_frequency": {
                "mode": "medium",
                "interval_minutes": 30,
                "probability": 80,
            },
            "proactive_screen_observation": {"enabled": False},
        },
    }


def test_runtime_validation_returns_typed_strategy() -> None:
    result = character_config.validate_reply_strategy_for_runtime(make_reply_strategy())

    assert isinstance(result, ReplyStrategyConfig)
    assert result.merge.window_seconds == 10
    assert result.live2d.model_id == "pixel-cat"


def test_runtime_validation_accepts_known_pixel_model_ids() -> None:
    for model_id in ("default", "pixel-cat", "pixel-dog", "pixel-slime"):
        payload = make_reply_strategy()
        payload["live2d"]["model_id"] = model_id

        result = character_config.validate_reply_strategy_for_runtime(payload)

        assert result.live2d.model_id == model_id


@pytest.mark.parametrize("invalid_model_id", ("Haru", "haru", "my-char"))
def test_runtime_validation_rejects_invalid_or_legacy_live2d_model_ids(
    invalid_model_id: str,
) -> None:
    payload = make_reply_strategy()
    payload["live2d"]["model_id"] = invalid_model_id

    with pytest.raises(ValidationError) as exc_info:
        character_config.validate_reply_strategy_for_runtime(payload)

    assert exc_info.value.code == "INVALID_CHARACTER_RUNTIME_CONFIG"


def test_runtime_validation_preserves_missing_config_error() -> None:
    with pytest.raises(ValidationError) as exc_info:
        character_config.validate_reply_strategy_for_runtime(None)

    assert exc_info.value.code == "INVALID_CHARACTER_RUNTIME_CONFIG"
