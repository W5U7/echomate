"""Versioned persistence format for reconstructing proactive message batches."""

from __future__ import annotations

from datetime import datetime
from typing import Final, Literal, cast

from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
)


LIVE2D_PROACTIVE_PAYLOAD_VERSION: Final[int] = 1
ScreenChangeLevel = Literal["initial", "unchanged", "minor", "major"]
_SCREEN_CHANGE_LEVELS: Final[frozenset[str]] = frozenset(
    {"initial", "unchanged", "minor", "major"}
)


class ProactiveExecutionPayloadError(ValueError):
    """Raised when a persisted proactive execution payload cannot be trusted."""


def serialize_proactive_batch(batch: PendingMessageBatch) -> dict[str, object]:
    """Convert an in-memory batch into the stable JSONB execution contract."""
    return {
        "payload_version": LIVE2D_PROACTIVE_PAYLOAD_VERSION,
        "batch": {
            "user_id": batch.user_id,
            "character_id": batch.character_id,
            "conversation_id": batch.conversation_id,
            "request_ids": list(batch.request_ids),
            "messages": [_serialize_command(item) for item in batch.messages],
            "merged_text": batch.merged_text,
            "window_started_at": batch.window_started_at.isoformat(),
            "window_closed_at": batch.window_closed_at.isoformat(),
            "trace_id": batch.trace_id,
            "retry_count": batch.retry_count,
            "source": batch.source,
            "display_target": batch.display_target,
            "trigger_type": batch.trigger_type,
            "observation_id": batch.observation_id,
            "companion_mode": batch.companion_mode,
            "proactive_context": _serialize_context(batch.proactive_context),
            "turn_kind": batch.turn_kind,
        },
    }


def deserialize_proactive_batch(payload: object) -> PendingMessageBatch:
    """Validate and rebuild a proactive batch from its persisted JSONB payload."""
    root = _mapping(payload, "execution_payload")
    version = root.get("payload_version")
    if version != LIVE2D_PROACTIVE_PAYLOAD_VERSION:
        raise ProactiveExecutionPayloadError(
            f"Unsupported proactive payload version: {version!r}"
        )
    batch = _mapping(root.get("batch"), "execution_payload.batch")
    request_ids = _strings(batch.get("request_ids"), "request_ids")
    if not request_ids:
        raise ProactiveExecutionPayloadError("request_ids must not be empty")
    messages = batch.get("messages")
    if not isinstance(messages, list):
        raise ProactiveExecutionPayloadError("messages must be a list")
    return PendingMessageBatch(
        user_id=_integer(batch.get("user_id"), "user_id"),
        character_id=_integer(batch.get("character_id"), "character_id"),
        conversation_id=_integer(batch.get("conversation_id"), "conversation_id"),
        request_ids=request_ids,
        messages=[_deserialize_command(item) for item in messages],
        merged_text=_string(batch.get("merged_text"), "merged_text"),
        window_started_at=_datetime(batch.get("window_started_at"), "window_started_at"),
        window_closed_at=_datetime(batch.get("window_closed_at"), "window_closed_at"),
        trace_id=_optional_string(batch.get("trace_id"), "trace_id"),
        retry_count=_non_negative_integer(batch.get("retry_count", 0), "retry_count"),
        source=_string(batch.get("source"), "source"),  # type: ignore[arg-type]
        display_target=_string(batch.get("display_target"), "display_target"),  # type: ignore[arg-type]
        trigger_type=_string(batch.get("trigger_type"), "trigger_type"),  # type: ignore[arg-type]
        observation_id=_optional_string(batch.get("observation_id"), "observation_id"),
        companion_mode=_boolean(batch.get("companion_mode"), "companion_mode"),
        proactive_context=_deserialize_context(batch.get("proactive_context")),
        turn_kind=_string(batch.get("turn_kind"), "turn_kind"),  # type: ignore[arg-type]
    )


def _serialize_command(command: InboundUserMessageCommand) -> dict[str, object]:
    return {
        "user_id": command.user_id,
        "character_id": command.character_id,
        "conversation_id": command.conversation_id,
        "user_message_id": command.user_message_id,
        "raw_text": command.raw_text,
        "normalized_text": command.normalized_text,
        "request_id": command.request_id,
        "trace_id": command.trace_id,
        "received_at": command.received_at.isoformat(),
    }


def _deserialize_command(value: object) -> InboundUserMessageCommand:
    command = _mapping(value, "message")
    return InboundUserMessageCommand(
        user_id=_integer(command.get("user_id"), "message.user_id"),
        character_id=_integer(command.get("character_id"), "message.character_id"),
        conversation_id=_optional_integer(command.get("conversation_id"), "message.conversation_id"),
        user_message_id=_optional_integer(command.get("user_message_id"), "message.user_message_id"),
        raw_text=_string(command.get("raw_text"), "message.raw_text"),
        normalized_text=_string(command.get("normalized_text"), "message.normalized_text"),
        request_id=_string(command.get("request_id"), "message.request_id"),
        trace_id=_optional_string(command.get("trace_id"), "message.trace_id"),
        received_at=_datetime(command.get("received_at"), "message.received_at"),
    )


def _serialize_context(context: ProactiveRuntimeContext | None) -> dict[str, object] | None:
    if context is None:
        return None
    return {
        "source": context.source,
        "trigger_type": context.trigger_type,
        "display_target": context.display_target,
        "companion_mode": context.companion_mode,
        "interaction_type": context.interaction_type,
        "observation_id": context.observation_id,
        "screen_summary": context.screen_summary,
        "screen_activity": context.screen_activity,
        "screen_confidence": context.screen_confidence,
        "screen_change_level": context.screen_change_level,
        "screen_change_summary": context.screen_change_summary,
        "screen_reference_observation_id": context.screen_reference_observation_id,
        "screen_similar_streak": context.screen_similar_streak,
        "screen_prior_similar_streak": context.screen_prior_similar_streak,
        "suggested_topic": context.suggested_topic,
        "constraints": list(context.constraints),
    }


def _deserialize_context(value: object) -> ProactiveRuntimeContext | None:
    if value is None:
        return None
    context = _mapping(value, "proactive_context")
    return ProactiveRuntimeContext(
        source=_string(context.get("source"), "context.source"),  # type: ignore[arg-type]
        trigger_type=_string(context.get("trigger_type"), "context.trigger_type"),  # type: ignore[arg-type]
        display_target=_string(context.get("display_target"), "context.display_target"),  # type: ignore[arg-type]
        companion_mode=_boolean(context.get("companion_mode"), "context.companion_mode"),
        interaction_type=_string(context.get("interaction_type"), "context.interaction_type"),  # type: ignore[arg-type]
        observation_id=_optional_string(context.get("observation_id"), "context.observation_id"),
        screen_summary=_optional_string(context.get("screen_summary"), "context.screen_summary"),
        screen_activity=_optional_string(context.get("screen_activity"), "context.screen_activity"),
        screen_confidence=_optional_integer(context.get("screen_confidence"), "context.screen_confidence"),
        screen_change_level=_optional_screen_change_level(
            context.get("screen_change_level"),
            "context.screen_change_level",
        ),
        screen_change_summary=_optional_string(
            context.get("screen_change_summary"),
            "context.screen_change_summary",
        ),
        screen_reference_observation_id=_optional_string(
            context.get("screen_reference_observation_id"),
            "context.screen_reference_observation_id",
        ),
        screen_similar_streak=_non_negative_integer(
            context.get("screen_similar_streak", 0),
            "context.screen_similar_streak",
        ),
        screen_prior_similar_streak=_non_negative_integer(
            context.get("screen_prior_similar_streak", 0),
            "context.screen_prior_similar_streak",
        ),
        suggested_topic=_optional_string(context.get("suggested_topic"), "context.suggested_topic"),
        constraints=tuple(_strings(context.get("constraints", []), "context.constraints")),
    )


def _mapping(value: object, field: str) -> dict[str, object]:
    if not isinstance(value, dict) or not all(isinstance(key, str) for key in value):
        raise ProactiveExecutionPayloadError(f"{field} must be an object")
    return value


def _string(value: object, field: str) -> str:
    if not isinstance(value, str):
        raise ProactiveExecutionPayloadError(f"{field} must be a string")
    return value


def _optional_string(value: object, field: str) -> str | None:
    return None if value is None else _string(value, field)


def _optional_screen_change_level(
    value: object,
    field: str,
) -> ScreenChangeLevel | None:
    if value is None:
        return None
    result = _string(value, field)
    if result not in _SCREEN_CHANGE_LEVELS:
        raise ProactiveExecutionPayloadError(
            f"{field} must be one of {sorted(_SCREEN_CHANGE_LEVELS)!r}"
        )
    return cast(ScreenChangeLevel, result)


def _strings(value: object, field: str) -> list[str]:
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise ProactiveExecutionPayloadError(f"{field} must be a string list")
    return list(value)


def _integer(value: object, field: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ProactiveExecutionPayloadError(f"{field} must be an integer")
    return value


def _non_negative_integer(value: object, field: str) -> int:
    result = _integer(value, field)
    if result < 0:
        raise ProactiveExecutionPayloadError(f"{field} must not be negative")
    return result


def _optional_integer(value: object, field: str) -> int | None:
    return None if value is None else _integer(value, field)


def _boolean(value: object, field: str) -> bool:
    if not isinstance(value, bool):
        raise ProactiveExecutionPayloadError(f"{field} must be a boolean")
    return value


def _datetime(value: object, field: str) -> datetime:
    text = _string(value, field)
    try:
        result = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ProactiveExecutionPayloadError(f"{field} must be an ISO datetime") from exc
    if result.tzinfo is None:
        raise ProactiveExecutionPayloadError(f"{field} must include a timezone")
    return result


__all__ = [
    "LIVE2D_PROACTIVE_PAYLOAD_VERSION",
    "ProactiveExecutionPayloadError",
    "deserialize_proactive_batch",
    "serialize_proactive_batch",
]
