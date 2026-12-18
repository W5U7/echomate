from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy.exc import IntegrityError

from app.contracts.message import ChunkTimingConfig, ReplyChunkPlan
from app.message.sender import message_sender as message_sender_module
from app.message.sender.message_sender import MessageSender


class _FakePublisher:
    def __init__(self) -> None:
        self.events: list[tuple[int, str, dict[str, object]]] = []

    async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
        self.events.append((user_id, event, data))


class _FakeDb:
    def __init__(self) -> None:
        self.commits = 0
        self.rollbacks = 0

    async def commit(self) -> None:
        self.commits += 1

    async def rollback(self) -> None:
        self.rollbacks += 1


def _sample_plan() -> ReplyChunkPlan:
    return ReplyChunkPlan(
        user_id=2,
        character_id=3,
        conversation_id=41,
        merged_user_content="看到报错了",
        full_reply_text="这一行少了个括号呀",
        sanitized_reply_text="这一行少了个括号呀",
        emotion="calm",
        chunk_list=["这一行少了个括号呀"],
        chunk_count=1,
        chunk_strategy="single",
        timing=ChunkTimingConfig(
            seconds_per_char=0.0,
            min_delay_seconds=0.0,
            max_delay_seconds=0.0,
        ),
        request_ids=["cand-1"],
        trace_id="trace-concurrent",
        source="proactive_screen_observation",
        display_target="live2d",
        trigger_type="screen",
        observation_id="obs-1",
        companion_mode=True,
        turn_kind="proactive",
    )


@pytest.mark.asyncio
async def test_message_sender_retries_on_concurrent_turn_index_integrity_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    publisher = _FakePublisher()
    sender = MessageSender(publisher)
    db = _FakeDb()
    conversation = SimpleNamespace(
        id=41,
        user_id=2,
        character_id=3,
        last_message_content=None,
        last_message_at=None,
    )
    events: list[str] = []
    turn_counter = {"value": 5}

    async def fake_find_by_key(**_kwargs: object) -> None:
        return None

    async def fake_find_by_user_ids(**_kwargs: object) -> None:
        return None

    async def fake_lock(**_kwargs: object) -> SimpleNamespace:
        events.append("lock")
        return conversation

    async def fake_next_turn(**_kwargs: object) -> int:
        turn_counter["value"] += 1
        events.append(f"turn:{turn_counter['value']}")
        return turn_counter["value"]

    async def fake_create_merge_history(**kwargs: object) -> SimpleNamespace:
        events.append(f"create_mh:{kwargs['turn_index']}")
        if kwargs["turn_index"] == 6:
            raise IntegrityError(
                "INSERT INTO merge_histories ...",
                {},
                Exception("duplicate key value violates unique constraint uq_merge_history_conversation_turn_index"),
            )
        return SimpleNamespace(
            id=88,
            turn_index=kwargs["turn_index"],
            source_assistant_message_ids=[],
            assistant_content=kwargs["assistant_content"],
            status=kwargs["status"],
        )

    async def fake_create_message(**kwargs: object) -> SimpleNamespace:
        return SimpleNamespace(
            id=901,
            conversation_id=kwargs["conversation_id"],
            sender_type=kwargs["sender_type"],
            content=kwargs["content"],
            emotion=kwargs["emotion"],
            merge_history_id=kwargs["merge_history_id"],
            turn_sequence=kwargs["turn_sequence"],
            message_group_type=kwargs["message_group_type"],
            created_at=datetime(2026, 12, 16, 12, 0, tzinfo=timezone.utc),
        )

    async def fake_reload(**_kwargs: object) -> SimpleNamespace:
        return conversation

    monkeypatch.setattr(
        message_sender_module,
        "get_completed_merge_history_by_idempotency_key",
        fake_find_by_key,
    )
    monkeypatch.setattr(message_sender_module, "lock_conversation_for_update", fake_lock)
    monkeypatch.setattr(message_sender_module, "get_next_turn_index", fake_next_turn)
    monkeypatch.setattr(message_sender_module, "create_merge_history", fake_create_merge_history)
    monkeypatch.setattr(message_sender_module, "create_message", fake_create_message)
    monkeypatch.setattr(message_sender_module, "_reload_conversation_or_raise", fake_reload)

    plan = _sample_plan()
    merge_history_id, assistant_messages = await sender.persist_reply_plan(
        db=db,  # type: ignore[arg-type]
        conversation=conversation,  # type: ignore[arg-type]
        plan=plan,
        source_user_message_ids=[],
        idempotency_key="live2d_proactive:obs_1",
    )
    await sender.publish_reply_events(
        plan=plan,
        merge_history_id=merge_history_id,
        assistant_messages=assistant_messages,
        extra_event_fields={
            "interaction_id": "int_abc",
            "compact_text": "少了个括号",
            "bubble_text": "这一行少了个括号呀",
            "topic_tag": "debugging",
            "app_category": "ide",
        },
    )

    assert merge_history_id == 88
    assert len(assistant_messages) == 1
    assert db.rollbacks == 1
    assert db.commits == 1
    assert events == ["lock", "turn:6", "create_mh:6", "lock", "turn:7", "create_mh:7"]
    assert [event_name for _, event_name, _ in publisher.events] == [
        "processing",
        "reply_chunk",
        "reply_done",
    ]
    assert publisher.events[1][2]["interaction_id"] == "int_abc"
    assert publisher.events[1][2]["compact_text"] == "少了个括号"
    assert publisher.events[2][2]["topic_tag"] == "debugging"


@pytest.mark.asyncio
async def test_send_pet_reaction_publishes_live2d_sse_without_db_writes() -> None:
    publisher = _FakePublisher()
    sender = MessageSender(publisher)

    await sender.send_pet_reaction(
        user_id=2,
        character_id=3,
        interaction_id="int_react_1",
        observation_id="obs_react_1",
        emotion="curious",
        micro_action="peek",
        duration_ms=2400,
        trace_id="trace-react",
    )

    assert len(publisher.events) == 1
    user_id, event_name, payload = publisher.events[0]
    assert user_id == 2
    assert event_name == "pet_reaction"
    assert payload["character_id"] == 3
    assert payload["display_target"] == "live2d"
    assert payload["interaction_id"] == "int_react_1"
    assert payload["observation_id"] == "obs_react_1"
    assert payload["emotion"] == "curious"
    assert payload["micro_action"] == "peek"
    assert payload["duration_ms"] == 2400
