from __future__ import annotations

from datetime import datetime, timezone
from typing import cast

import pytest

from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
)
from app.live2d_proactive.application.execution_payload import (
    ProactiveExecutionPayloadError,
    deserialize_proactive_batch,
    serialize_proactive_batch,
)
from app.live2d_proactive.application.runtime_context import build_proactive_runtime_context


def test_execution_payload_round_trips_complete_proactive_batch() -> None:
    now = datetime(2026, 7, 18, 12, 30, tzinfo=timezone.utc)
    command = InboundUserMessageCommand(
        user_id=1,
        character_id=2,
        conversation_id=3,
        user_message_id=None,
        raw_text="trusted instruction",
        normalized_text="trusted instruction",
        request_id="request-1",
        trace_id="trace-1",
        received_at=now,
    )
    context = ProactiveRuntimeContext(
        source="system_nudge",
        trigger_type="manual",
        display_target="live2d",
        companion_mode=True,
        interaction_type="manual_topic",
        observation_id=None,
        screen_summary="Editor is open",
        screen_activity="writing",
        screen_change_summary="The editor changed to a test result.",
        suggested_topic="Ask about progress",
        constraints=("brief", "natural"),
    )
    batch = PendingMessageBatch(
        user_id=1,
        character_id=2,
        conversation_id=3,
        request_ids=["request-1"],
        messages=[command],
        merged_text="trusted instruction",
        window_started_at=now,
        window_closed_at=now,
        trace_id="trace-1",
        source="system_nudge",
        display_target="live2d",
        trigger_type="manual",
        observation_id=None,
        companion_mode=True,
        proactive_context=context,
        turn_kind="proactive",
    )

    payload = serialize_proactive_batch(batch)
    serialized_batch = cast(dict[str, object], payload["batch"])
    serialized_context = cast(dict[str, object], serialized_batch["proactive_context"])
    assert serialized_context["screen_change_summary"] == "The editor changed to a test result."
    assert serialized_context["suggested_topic"] == "Ask about progress"

    restored = deserialize_proactive_batch(payload)
    assert restored == batch


def test_runtime_context_normalizes_manual_topic() -> None:
    context = build_proactive_runtime_context(
        source="system_nudge",
        trigger_type="manual",
        observation_id=None,
        interaction_type="manual_topic",
        requested_topic="  聊聊今天的进展  ",
    )

    assert context.interaction_type == "manual_topic"
    assert context.suggested_topic == "聊聊今天的进展"
    assert context.screen_summary is None


@pytest.mark.parametrize(
    "payload",
    (
        None,
        {},
        {"payload_version": 99, "batch": {}},
        {"payload_version": 1, "batch": {"request_ids": []}},
    ),
)
def test_execution_payload_rejects_missing_or_unsupported_contract(payload: object) -> None:
    with pytest.raises(ProactiveExecutionPayloadError):
        deserialize_proactive_batch(payload)
