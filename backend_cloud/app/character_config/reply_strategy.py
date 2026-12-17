from __future__ import annotations

import copy
from typing import cast

from pydantic import ValidationError as PydanticValidationError

from app.contracts.live2d import (
    DEFAULT_LIVE2D_MODEL_ID,
    default_live2d_proactive_frequency_for_persist,
    default_live2d_proactive_quiet_hours_for_persist,
    default_live2d_proactive_screen_observation_for_persist,
)
from app.core.errors import ValidationError
from app.schemas.character_model import JSONObject, ReplyStrategyConfig


DEFAULT_MERGE_WINDOW_SECONDS = 10
DEFAULT_CHUNK_SECONDS_PER_CHAR = 0.3
DEFAULT_CHUNK_MIN_DELAY_SECONDS = 0.2
DEFAULT_CHUNK_MAX_DELAY_SECONDS = 4.0

DEFAULT_REPLY_STRATEGY: JSONObject = {
    "merge": {
        "window_seconds": DEFAULT_MERGE_WINDOW_SECONDS,
    },
    "chunk_timing": {
        "seconds_per_char": DEFAULT_CHUNK_SECONDS_PER_CHAR,
        "min_delay_seconds": DEFAULT_CHUNK_MIN_DELAY_SECONDS,
        "max_delay_seconds": DEFAULT_CHUNK_MAX_DELAY_SECONDS,
    },
    "live2d": {
        "model_id": DEFAULT_LIVE2D_MODEL_ID,
        "proactive_frequency": cast(
            JSONObject, default_live2d_proactive_frequency_for_persist()
        ),
        "proactive_screen_observation": cast(
            JSONObject, default_live2d_proactive_screen_observation_for_persist()
        ),
        "quiet_hours": cast(
            JSONObject, default_live2d_proactive_quiet_hours_for_persist()
        ),
    },
}


def default_reply_strategy_for_persist() -> JSONObject:
    """Return an independent, validated default persistence payload."""
    strategy = copy.deepcopy(DEFAULT_REPLY_STRATEGY)
    return cast(JSONObject, ReplyStrategyConfig.model_validate(strategy).model_dump(mode="json"))


def normalize_reply_strategy_for_persist(
    value: dict[str, object] | ReplyStrategyConfig | None,
) -> JSONObject:
    """Validate and normalize a reply strategy before persistence."""
    if value is None:
        return default_reply_strategy_for_persist()
    if isinstance(value, ReplyStrategyConfig):
        return cast(JSONObject, value.model_dump(mode="json"))
    try:
        config = ReplyStrategyConfig.model_validate(value)
    except PydanticValidationError as exc:
        raise ValidationError(
            "Reply strategy config is invalid",
            code="INVALID_REPLY_STRATEGY_CONFIG",
            details=exc.errors(include_url=False),
        ) from exc
    return cast(JSONObject, config.model_dump(mode="json"))


__all__ = [
    "DEFAULT_CHUNK_MAX_DELAY_SECONDS",
    "DEFAULT_CHUNK_MIN_DELAY_SECONDS",
    "DEFAULT_CHUNK_SECONDS_PER_CHAR",
    "DEFAULT_LIVE2D_MODEL_ID",
    "DEFAULT_MERGE_WINDOW_SECONDS",
    "DEFAULT_REPLY_STRATEGY",
    "default_reply_strategy_for_persist",
    "normalize_reply_strategy_for_persist",
]
