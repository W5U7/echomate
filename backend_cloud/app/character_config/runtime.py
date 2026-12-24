"""Runtime validation for persisted character configuration."""

from __future__ import annotations

from collections.abc import Mapping

from pydantic import ValidationError as PydanticValidationError

from app.contracts.live2d import (
    DEFAULT_LIVE2D_MODEL_ID,
    Live2DModelId,
    normalize_live2d_model_id,
)
from app.core.errors import ValidationError
from app.schemas.character_model import ReplyStrategyConfig


def validate_reply_strategy_for_runtime(
    reply_strategy: object | None,
) -> ReplyStrategyConfig:
    """Return a typed runtime strategy or the stable application error."""
    if reply_strategy is None:
        raise ValidationError(
            "Character reply_strategy is required",
            code="INVALID_CHARACTER_RUNTIME_CONFIG",
        )
    try:
        return ReplyStrategyConfig.model_validate(reply_strategy)
    except PydanticValidationError as exc:
        raise ValidationError(
            "Character reply_strategy is invalid",
            code="INVALID_CHARACTER_RUNTIME_CONFIG",
            details=exc.errors(include_url=False),
        ) from exc


def resolve_live2d_model_id(reply_strategy: object | None) -> Live2DModelId:
    """从角色 reply_strategy 读取规范化 live2d.model_id，缺失或非标准配置安全回退 default。"""
    if isinstance(reply_strategy, ReplyStrategyConfig):
        return normalize_live2d_model_id(reply_strategy.live2d.model_id)
    if not isinstance(reply_strategy, Mapping):
        return DEFAULT_LIVE2D_MODEL_ID
    live2d = reply_strategy.get("live2d")
    if not isinstance(live2d, Mapping):
        return DEFAULT_LIVE2D_MODEL_ID
    return normalize_live2d_model_id(live2d.get("model_id"))


__all__ = ["resolve_live2d_model_id", "validate_reply_strategy_for_runtime"]
