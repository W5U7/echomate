from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

from app.character_runtime.state_resolver import RuntimeStateResolver
from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
)


def make_batch() -> PendingMessageBatch:
    received_at = datetime(2026, 5, 24, 12, 0, tzinfo=timezone.utc)
    command = InboundUserMessageCommand(
        user_id=1,
        character_id=10,
        conversation_id=100,
        user_message_id=501,
        raw_text=" hello ",
        normalized_text="hello",
        request_id=uuid4().hex,
        trace_id="trace-state",
        received_at=received_at,
    )
    return PendingMessageBatch(
        user_id=command.user_id,
        character_id=command.character_id,
        conversation_id=command.conversation_id or 100,
        request_ids=[command.request_id],
        messages=[command],
        merged_text=command.normalized_text,
        window_started_at=received_at,
        window_closed_at=received_at,
        trace_id=command.trace_id,
    )


def test_runtime_state_resolver_maps_proactive_context() -> None:
    batch = make_batch()
    proactive_context = ProactiveRuntimeContext(
        source="system_nudge",
        trigger_type="manual",
        display_target="live2d",
        companion_mode=True,
        interaction_type="manual_topic",
        suggested_topic="The TypeScript error.",
        constraints=("Keep the reply short.",),
    )
    batch.proactive_context = proactive_context
    batch.turn_kind = "proactive"

    state = RuntimeStateResolver().resolve(batch=batch)

    assert state.proactive_context is proactive_context
    assert state.turn_kind == "proactive"
    assert state.current_user_message == ""
    assert state.runtime_instruction == "hello"
    assert state.retrieval_query == "The TypeScript error."
