"""Runtime validation for persisted character configuration."""

from __future__ import annotations

from pydantic import ValidationError as PydanticValidationError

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


__all__ = ["validate_reply_strategy_for_runtime"]
