from __future__ import annotations

from dataclasses import MISSING, fields
from datetime import datetime, timezone

from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
)


def _field_names(model_type: type[object]) -> frozenset[str]:
    return frozenset(field.name for field in fields(model_type))


def _field_defaults(model_type: type[object]) -> dict[str, object]:
    return {
        field.name: field.default
        for field in fields(model_type)
        if field.default is not MISSING
    }


def test_message_command_and_batch_field_contracts() -> None:
    assert _field_names(InboundUserMessageCommand) == {
        "user_id",
        "character_id",
        "conversation_id",
        "user_message_id",
        "raw_text",
        "normalized_text",
        "request_id",
        "trace_id",
        "received_at",
    }
    assert _field_defaults(InboundUserMessageCommand) == {}

    assert _field_names(PendingMessageBatch) == {
        "user_id",
        "character_id",
        "conversation_id",
        "request_ids",
        "messages",
        "merged_text",
        "window_started_at",
        "window_closed_at",
        "trace_id",
        "retry_count",
        "source",
        "display_target",
        "trigger_type",
        "observation_id",
        "companion_mode",
        "proactive_context",
        "turn_kind",
    }
    assert _field_defaults(PendingMessageBatch) == {
        "retry_count": 0,
        "source": "user_message",
        "display_target": "chat",
        "trigger_type": "manual",
        "observation_id": None,
        "companion_mode": False,
        "proactive_context": None,
        "turn_kind": "user",
    }

    assert _field_names(ProactiveRuntimeContext) == {
        "source",
        "trigger_type",
        "display_target",
        "companion_mode",
        "interaction_type",
        "observation_id",
        "screen_summary",
        "screen_activity",
        "screen_confidence",
        "screen_change_level",
        "screen_change_summary",
        "screen_reference_observation_id",
        "screen_similar_streak",
        "screen_prior_similar_streak",
        "suggested_topic",
        "constraints",
    }
    assert _field_defaults(ProactiveRuntimeContext) == {
        "interaction_type": "periodic_checkin",
        "observation_id": None,
        "screen_summary": None,
        "screen_activity": None,
        "screen_confidence": None,
        "screen_change_level": None,
        "screen_change_summary": None,
        "screen_reference_observation_id": None,
        "screen_similar_streak": 0,
        "screen_prior_similar_streak": 0,
        "suggested_topic": None,
        "constraints": (),
    }


def test_pending_batch_default_values_contract() -> None:
    received_at = datetime(2026, 7, 11, 9, 30, tzinfo=timezone.utc)
    command = InboundUserMessageCommand(
        user_id=7,
        character_id=11,
        conversation_id=42,
        user_message_id=101,
        raw_text="你好",
        normalized_text="你好",
        request_id="request-contract",
        trace_id=None,
        received_at=received_at,
    )

    batch = PendingMessageBatch(
        user_id=7,
        character_id=11,
        conversation_id=42,
        request_ids=["request-contract"],
        messages=[command],
        merged_text="你好",
        window_started_at=received_at,
        window_closed_at=received_at,
        trace_id=None,
    )

    assert batch.first_request_id() == "request-contract"
    assert batch.retry_count == 0
    assert batch.source == "user_message"
    assert batch.display_target == "chat"
    assert batch.trigger_type == "manual"
    assert batch.observation_id is None
    assert batch.companion_mode is False
    assert batch.proactive_context is None
    assert batch.turn_kind == "user"
