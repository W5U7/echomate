from __future__ import annotations

from datetime import date, datetime, timezone
from uuid import uuid4

from app.character_runtime.state_resolver import RuntimeStateResolver
from app.contracts.runtime import CharacterReplyContext, ConversationHistoryItem
from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
)
from app.user_persona.public import resolve_user_astro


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


def test_runtime_state_resolver_maps_batch_and_character_context() -> None:
    created_at = datetime(2026, 5, 24, 11, 59, tzinfo=timezone.utc)
    history = [
        ConversationHistoryItem(
            id=1,
            sender_type="user",
            content="previous message",
            message_group_type="merged_user",
            merge_history_id=1,
            created_at=created_at,
        )
    ]
    context = CharacterReplyContext(
        system_prompt="role prompt",
        personality_traits="calm",
        speaking_style="short",
        user_astro=resolve_user_astro(date(1998, 7, 12)),
    )

    state = RuntimeStateResolver().resolve(
        batch=make_batch(),
        character_context=context,
        history_messages=history,
    )

    assert state.user_id == 1
    assert state.character_id == 10
    assert state.conversation_id == 100
    assert state.current_user_message == "hello"
    assert state.system_prompt == "role prompt"
    assert state.history_messages == history
    assert state.user_astro is context.user_astro


def test_runtime_state_resolver_maps_proactive_context() -> None:
    batch = make_batch()
    proactive_context = ProactiveRuntimeContext(
        source="proactive_screen_observation",
        trigger_type="screen",
        display_target="live2d",
        companion_mode=True,
        observation_id="obs-1",
        screen_summary="The user is reading an error.",
        screen_activity="coding",
        screen_confidence=82,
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
    assert state.retrieval_query == "The user is reading an error. coding The TypeScript error."
