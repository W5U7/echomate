from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.core.errors import AppError
from app.contracts.message import ChunkTimingConfig, ReplyChunkPlan
from app.crud.merge_history import build_merge_history_idempotency_key
from app.message.sender import message_sender as message_sender_module
from app.message.sender.message_sender import MessageSender
from app.models.enums import MessageSenderType


class FakeDb:
    def __init__(self) -> None:
        self.commit_count = 0

    async def commit(self) -> None:
        self.commit_count += 1


class FakePublisher:
    def __init__(self) -> None:
        self.published: list[tuple[int, str, dict[str, object]]] = []

    async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
        self.published.append((user_id, event, data))


async def _persist_and_publish(
    sender: MessageSender,
    *,
    db: object,
    conversation: object,
    plan: ReplyChunkPlan,
    source_user_message_ids: list[int],
) -> tuple[int, list[object]]:
    merge_history_id, assistant_messages = await sender.persist_reply_plan(
        db=db,  # type: ignore[arg-type]
        conversation=conversation,  # type: ignore[arg-type]
        plan=plan,
        source_user_message_ids=source_user_message_ids,
    )
    await sender.publish_reply_events(
        plan=plan,
        merge_history_id=merge_history_id,
        assistant_messages=assistant_messages,
    )
    return merge_history_id, assistant_messages  # type: ignore[return-value]


@pytest.mark.asyncio
async def test_send_reply_plan_writes_assistant_messages_and_publishes_events(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    publisher = FakePublisher()
    sender = MessageSender(publisher)  # type: ignore[arg-type]
    conversation = SimpleNamespace(id=100, user_id=1, character_id=10)
    merge_history = SimpleNamespace(
        id=900,
        source_assistant_message_ids=[],
        assistant_content="",
    )
    created_messages: list[object] = []
    created_merge_history_kwargs: dict[str, object] = {}

    async def fake_get_next_turn_index(*, db: object, conversation_id: int) -> int:
        assert conversation_id == conversation.id
        return 3

    async def fake_get_completed_merge_history_by_idempotency_key(**kwargs: object) -> object | None:
        assert kwargs["conversation_id"] == conversation.id
        assert kwargs["idempotency_key"] == build_merge_history_idempotency_key(
            conversation_id=conversation.id,
            source_user_message_ids=[501, 502],
        )
        return None

    async def fake_create_merge_history(**kwargs: object) -> object:
        created_merge_history_kwargs.update(kwargs)
        return merge_history

    async def fake_create_message(
        *,
        db: object,
        conversation_id: int,
        sender_type: MessageSenderType,
        content: str,
        emotion: str | None = None,
        merge_history_id: int | None = None,
    ) -> object:
        message = SimpleNamespace(
            id=700 + len(created_messages) + 1,
            conversation_id=conversation_id,
            sender_type=sender_type,
            content=content,
            emotion=emotion,
            merge_history_id=merge_history_id,
            created_at=datetime.now(timezone.utc),
        )
        created_messages.append(message)
        return message

    async def fake_get_conversation_by_id(*, db: object, conversation_id: int) -> Conversation:
        assert conversation_id == conversation.id
        return conversation

    monkeypatch.setattr(message_sender_module, "get_next_turn_index", fake_get_next_turn_index)
    monkeypatch.setattr(
        message_sender_module,
        "get_completed_merge_history_by_idempotency_key",
        fake_get_completed_merge_history_by_idempotency_key,
    )
    monkeypatch.setattr(message_sender_module, "create_merge_history", fake_create_merge_history)
    monkeypatch.setattr(message_sender_module, "create_message", fake_create_message)
    monkeypatch.setattr(message_sender_module, "get_conversation_by_id", fake_get_conversation_by_id)

    plan = ReplyChunkPlan(
        user_id=1,
        character_id=10,
        conversation_id=100,
        merged_user_content="hello",
        full_reply_text="first\nsecond",
        sanitized_reply_text="first\nsecond",
        emotion="happy",
        chunk_list=["first", "second"],
        chunk_count=2,
        chunk_strategy="fixed",
        timing=ChunkTimingConfig(
            seconds_per_char=0,
            min_delay_seconds=0,
            max_delay_seconds=0,
        ),
        request_ids=["req-1", "req-2"],
        trace_id="trace-sender",
    )

    merge_history_id, assistant_messages = await _persist_and_publish(
        sender,
        db=db,
        conversation=conversation,
        plan=plan,
        source_user_message_ids=[501, 502],
    )

    assert db.commit_count == 1
    assert merge_history_id == 900
    assert assistant_messages == created_messages
    assert [message.content for message in created_messages] == ["first", "second"]
    assert [message.emotion for message in created_messages] == ["happy", "happy"]
    assert [message.merge_history_id for message in created_messages] == [900, 900]

    assert created_merge_history_kwargs["turn_index"] == 3
    assert created_merge_history_kwargs["source_user_message_ids"] == [501, 502]
    assert created_merge_history_kwargs["merged_user_content"] == "hello"
    assert created_merge_history_kwargs["turn_kind"] == "user"
    assert merge_history.assistant_content == "first\nsecond"
    assert conversation.last_message_content == "second"

    events = [event for _, event, _ in publisher.published]
    assert events == ["processing", "reply_chunk", "reply_chunk", "reply_done"]
    done_payload = publisher.published[-1][2]
    assert done_payload["merge_history_id"] == 900
    assert done_payload["assistant_message_ids"] == [701, 702]
    assert done_payload["assistant_messages"][0]["emotion"] == "happy"
    assert "assistant_message" not in done_payload
    assert done_payload["conversation_id"] == conversation.id


@pytest.mark.asyncio
async def test_send_reply_plan_reuses_existing_merge_history_without_creating_messages(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    publisher = FakePublisher()
    sender = MessageSender(publisher)  # type: ignore[arg-type]
    conversation = SimpleNamespace(id=100, user_id=1, character_id=10)
    existing_merge_history = SimpleNamespace(id=900)
    existing_messages = [
        SimpleNamespace(
            id=701,
            conversation_id=100,
            sender_type=MessageSenderType.ASSISTANT,
            content="first",
            emotion="sad",
            merge_history_id=900,
            created_at=datetime.now(timezone.utc),
        ),
        SimpleNamespace(
            id=702,
            conversation_id=100,
            sender_type=MessageSenderType.ASSISTANT,
            content="second",
            emotion="sad",
            merge_history_id=900,
            created_at=datetime.now(timezone.utc),
        ),
    ]

    async def fake_get_completed_merge_history_by_idempotency_key(**kwargs: object) -> object:
        assert kwargs["conversation_id"] == conversation.id
        assert kwargs["idempotency_key"] == build_merge_history_idempotency_key(
            conversation_id=conversation.id,
            source_user_message_ids=[501, 502],
        )
        return existing_merge_history

    async def fake_list_assistant_messages_by_merge_history_id(**kwargs: object) -> list[object]:
        assert kwargs["merge_history_id"] == 900
        return existing_messages

    async def fail_create_merge_history(**_: object) -> object:
        raise AssertionError("create_merge_history should not be called")

    async def fail_create_message(**_: object) -> object:
        raise AssertionError("create_message should not be called")

    monkeypatch.setattr(
        message_sender_module,
        "get_completed_merge_history_by_idempotency_key",
        fake_get_completed_merge_history_by_idempotency_key,
    )
    monkeypatch.setattr(
        message_sender_module,
        "list_assistant_messages_by_merge_history_id",
        fake_list_assistant_messages_by_merge_history_id,
    )
    monkeypatch.setattr(message_sender_module, "create_merge_history", fail_create_merge_history)
    monkeypatch.setattr(message_sender_module, "create_message", fail_create_message)

    plan = ReplyChunkPlan(
        user_id=1,
        character_id=10,
        conversation_id=100,
        merged_user_content="hello",
        full_reply_text="new reply should not be used",
        sanitized_reply_text="new reply should not be used",
        emotion="angry",
        chunk_list=["new reply should not be used"],
        chunk_count=1,
        chunk_strategy="fixed",
        timing=ChunkTimingConfig(
            seconds_per_char=0,
            min_delay_seconds=0,
            max_delay_seconds=0,
        ),
        request_ids=["req-1", "req-2"],
        trace_id="trace-sender",
    )

    merge_history_id, assistant_messages = await _persist_and_publish(
        sender,
        db=db,
        conversation=conversation,
        plan=plan,
        source_user_message_ids=[501, 502],
    )

    assert db.commit_count == 0
    assert merge_history_id == 900
    assert assistant_messages == existing_messages
    events = [event for _, event, _ in publisher.published]
    assert events == ["processing", "reply_chunk", "reply_chunk", "reply_done"]
    assert [publisher.published[1][2]["chunk_text"], publisher.published[2][2]["chunk_text"]] == [
        "first",
        "second",
    ]
    assert publisher.published[-1][2]["merge_history_id"] == 900


@pytest.mark.asyncio
async def test_send_reply_plan_does_not_requery_conversation_after_commit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    publisher = FakePublisher()
    sender = MessageSender(publisher)  # type: ignore[arg-type]
    conversation = SimpleNamespace(id=100, user_id=1, character_id=10)
    merge_history = SimpleNamespace(
        id=900,
        source_assistant_message_ids=[],
        assistant_content="",
    )

    async def fake_get_next_turn_index(*, db: object, conversation_id: int) -> int:
        return 3

    async def fake_get_completed_merge_history_by_idempotency_key(**kwargs: object) -> object | None:
        return None

    async def fake_create_merge_history(**kwargs: object) -> object:
        return merge_history

    async def fake_create_message(**kwargs: object) -> object:
        return SimpleNamespace(
            id=701,
            conversation_id=kwargs["conversation_id"],
            sender_type=kwargs["sender_type"],
            content=kwargs["content"],
            emotion=kwargs["emotion"],
            merge_history_id=kwargs["merge_history_id"],
            created_at=datetime.now(timezone.utc),
        )

    async def unexpected_get_conversation_by_id(*, db: object, conversation_id: int) -> object | None:
        raise AssertionError("MessageSender must not re-query DB after commit")

    monkeypatch.setattr(message_sender_module, "get_next_turn_index", fake_get_next_turn_index)
    monkeypatch.setattr(
        message_sender_module,
        "get_completed_merge_history_by_idempotency_key",
        fake_get_completed_merge_history_by_idempotency_key,
    )
    monkeypatch.setattr(message_sender_module, "create_merge_history", fake_create_merge_history)
    monkeypatch.setattr(message_sender_module, "create_message", fake_create_message)
    monkeypatch.setattr(
        message_sender_module,
        "get_conversation_by_id",
        unexpected_get_conversation_by_id,
        raising=False,
    )

    plan = ReplyChunkPlan(
        user_id=1,
        character_id=10,
        conversation_id=100,
        merged_user_content="hello",
        full_reply_text="reply",
        sanitized_reply_text="reply",
        emotion=None,
        chunk_list=["reply"],
        chunk_count=1,
        chunk_strategy="fixed",
        timing=ChunkTimingConfig(
            seconds_per_char=0,
            min_delay_seconds=0,
            max_delay_seconds=0,
        ),
        request_ids=["req-1"],
        trace_id="trace-sender",
    )

    await _persist_and_publish(
        sender,
        db=db,
        conversation=conversation,
        plan=plan,
        source_user_message_ids=[501],
    )

    assert db.commit_count == 1
    assert [event for _, event, _ in publisher.published] == ["processing", "reply_chunk", "reply_done"]


@pytest.mark.asyncio
async def test_send_existing_reply_preserves_live2d_delivery_metadata() -> None:
    publisher = FakePublisher()
    sender = MessageSender(publisher)  # type: ignore[arg-type]
    assistant_messages = [
        SimpleNamespace(
            id=701,
            conversation_id=100,
            sender_type=MessageSenderType.ASSISTANT,
            content="我来看看你在忙什么。",
            emotion="happy",
            merge_history_id=900,
            created_at=datetime.now(timezone.utc),
        )
    ]

    await sender.send_existing_reply(
        user_id=1,
        character_id=10,
        conversation_id=100,
        request_ids=["req-live2d"],
        trace_id="trace-live2d",
        merge_history_id=900,
        assistant_messages=assistant_messages,
        source="system_nudge",
        display_target="live2d",
        trigger_type="schedule",
        observation_id="obs-1",
        companion_mode=True,
        extra_event_fields={
            "interaction_id": "int_abc",
            "compact_text": "看看你在忙啥",
            "topic_tag": "debugging",
        },
    )

    assert [event for _, event, _ in publisher.published] == ["processing", "reply_chunk", "reply_done"]
    for _, _, payload in publisher.published:
        assert payload["source"] == "system_nudge"
        assert payload["display_target"] == "live2d"
        assert payload["trigger_type"] == "schedule"
        assert payload["observation_id"] == "obs-1"
        assert payload["companion_mode"] is True
    assert publisher.published[1][2]["interaction_id"] == "int_abc"
    assert publisher.published[1][2]["compact_text"] == "看看你在忙啥"
    assert publisher.published[2][2]["topic_tag"] == "debugging"


@pytest.mark.asyncio
async def test_send_existing_reply_rejects_empty_request_ids() -> None:
    publisher = FakePublisher()
    sender = MessageSender(publisher)  # type: ignore[arg-type]
    assistant_messages = [
        SimpleNamespace(
            id=701,
            conversation_id=100,
            sender_type=MessageSenderType.ASSISTANT,
            content="reply",
            emotion=None,
            merge_history_id=900,
            created_at=datetime.now(timezone.utc),
        )
    ]

    with pytest.raises(ValueError, match="requires at least one request_id"):
        await sender.send_existing_reply(
            user_id=1,
            character_id=10,
            conversation_id=100,
            request_ids=[],
            trace_id="trace-empty",
            merge_history_id=900,
            assistant_messages=assistant_messages,
        )

    assert publisher.published == []


@pytest.mark.asyncio
async def test_send_reply_plan_retries_on_turn_index_integrity_race(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from sqlalchemy.exc import IntegrityError

    class RaceDb:
        def __init__(self) -> None:
            self.commit_count = 0
            self.rollback_count = 0
            self.executed: list[object] = []

        async def execute(self, stmt: object) -> None:
            self.executed.append(stmt)

        async def commit(self) -> None:
            self.commit_count += 1
            if self.commit_count == 1:
                raise IntegrityError("INSERT", {}, Exception("uk_merge_history_conversation_turn"))

        async def rollback(self) -> None:
            self.rollback_count += 1

    db = RaceDb()
    publisher = FakePublisher()
    sender = MessageSender(publisher)  # type: ignore[arg-type]
    conversation = SimpleNamespace(id=100, user_id=1, character_id=10)
    turns = iter([3, 4])

    async def fake_get_next_turn_index(*, db: object, conversation_id: int) -> int:
        return next(turns)

    async def fake_none(**kwargs: object) -> None:
        return None

    created_turn_indices: list[object] = []

    async def fake_create_merge_history(**kwargs: object) -> object:
        created_turn_indices.append(kwargs["turn_index"])
        return SimpleNamespace(
            id=901,
            turn_index=kwargs["turn_index"],
            source_assistant_message_ids=[],
            assistant_content="",
        )

    async def fake_create_message(**kwargs: object) -> object:
        return SimpleNamespace(
            id=701,
            conversation_id=kwargs["conversation_id"],
            sender_type=kwargs["sender_type"],
            content=kwargs["content"],
            emotion=kwargs["emotion"],
            merge_history_id=kwargs["merge_history_id"],
            created_at=datetime.now(timezone.utc),
        )

    async def fake_get_conversation_by_id(*, db: object, conversation_id: int) -> object:
        return conversation

    monkeypatch.setattr(message_sender_module, "get_next_turn_index", fake_get_next_turn_index)
    monkeypatch.setattr(message_sender_module, "get_completed_merge_history_by_idempotency_key", fake_none)
    monkeypatch.setattr(message_sender_module, "create_merge_history", fake_create_merge_history)
    monkeypatch.setattr(message_sender_module, "create_message", fake_create_message)
    monkeypatch.setattr(message_sender_module, "get_conversation_by_id", fake_get_conversation_by_id)

    plan = ReplyChunkPlan(
        user_id=1,
        character_id=10,
        conversation_id=100,
        merged_user_content="hello",
        full_reply_text="reply",
        sanitized_reply_text="reply",
        emotion="calm",
        chunk_list=["reply"],
        chunk_count=1,
        chunk_strategy="fixed",
        timing=ChunkTimingConfig(seconds_per_char=0, min_delay_seconds=0, max_delay_seconds=0),
        request_ids=["req-race"],
        trace_id="trace-race",
    )

    merge_history_id, messages = await _persist_and_publish(
        sender,
        db=db,
        conversation=conversation,
        plan=plan,
        source_user_message_ids=[501],
    )

    assert merge_history_id == 901
    assert created_turn_indices == [3, 4]
    assert len(messages) == 1
    assert db.rollback_count == 1
    assert db.commit_count == 2
    assert len(db.executed) == 2
    assert "FOR UPDATE" in str(db.executed[0])


@pytest.mark.asyncio
async def test_send_existing_reply_skips_delay_for_first_chunk_and_paces_subsequent_chunks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sleeps: list[float] = []
    monkeypatch.setattr(message_sender_module.asyncio, "sleep", lambda d: _record_sleep(sleeps, d))

    sender = MessageSender(FakePublisher())  # type: ignore[arg-type]
    now = datetime.now(timezone.utc)
    assistant_messages = [
        SimpleNamespace(
            id=700 + i, conversation_id=100, sender_type=MessageSenderType.ASSISTANT,
            content=text, emotion="calm", merge_history_id=900, created_at=now,
        )
        for i, text in enumerate(("first chunk", "second chunk"), start=1)
    ]

    await sender.send_existing_reply(
        user_id=1, character_id=10, conversation_id=100, request_ids=["req-pace"],
        trace_id="trace-pace", merge_history_id=900, assistant_messages=assistant_messages,
        timing=ChunkTimingConfig(seconds_per_char=0.1, min_delay_seconds=0.5, max_delay_seconds=2.0),
    )
    assert sleeps == [pytest.approx(1.2)]


async def _record_sleep(bucket: list[float], delay: float) -> None:
    bucket.append(delay)


@pytest.mark.asyncio
async def test_persist_reply_plan_with_commit_false_stages_inside_savepoint_and_retries_without_outer_rollback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from contextlib import asynccontextmanager
    from sqlalchemy.exc import IntegrityError

    class SavepointDb:
        def __init__(self) -> None:
            self.commit_count = 0
            self.rollback_count = 0
            self.flush_count = 0
            self.savepoint_entries = 0
            self.savepoint_rollbacks = 0

        @asynccontextmanager
        async def begin_nested(self):
            self.savepoint_entries += 1
            try:
                yield self
            except Exception:
                self.savepoint_rollbacks += 1
                raise

        async def flush(self) -> None:
            self.flush_count += 1

        async def commit(self) -> None:
            self.commit_count += 1

        async def rollback(self) -> None:
            self.rollback_count += 1

    db = SavepointDb()
    sender = MessageSender(FakePublisher())  # type: ignore[arg-type]
    conversation = SimpleNamespace(id=100, user_id=1, character_id=10)
    turns = iter([1, 2])

    async def fake_none(**_kwargs: object) -> None:
        return None

    async def fake_lock(**_kwargs: object) -> object:
        return conversation

    async def fake_next_turn(**_kwargs: object) -> int:
        return next(turns)

    async def fake_create_mh(**kwargs: object) -> object:
        if kwargs["turn_index"] == 1:
            raise IntegrityError("INSERT", {}, Exception("turn race"))
        return SimpleNamespace(id=912, turn_index=2, assistant_content="")

    async def fake_create_msg(**kwargs: object) -> object:
        return SimpleNamespace(
            id=801,
            conversation_id=kwargs["conversation_id"],
            sender_type=kwargs["sender_type"],
            content=kwargs["content"],
            emotion=kwargs["emotion"],
            merge_history_id=kwargs["merge_history_id"],
            created_at=datetime.now(timezone.utc),
        )

    monkeypatch.setattr(message_sender_module, "get_completed_merge_history_by_idempotency_key", fake_none)
    monkeypatch.setattr(message_sender_module, "lock_conversation_for_update", fake_lock)
    monkeypatch.setattr(message_sender_module, "get_next_turn_index", fake_next_turn)
    monkeypatch.setattr(message_sender_module, "create_merge_history", fake_create_mh)
    monkeypatch.setattr(message_sender_module, "create_message", fake_create_msg)

    plan = ReplyChunkPlan(
        user_id=1,
        character_id=10,
        conversation_id=100,
        merged_user_content="hello",
        full_reply_text="staged reply",
        sanitized_reply_text="staged reply",
        emotion="calm",
        chunk_list=["staged reply"],
        chunk_count=1,
        chunk_strategy="single",
        timing=None,
        request_ids=["req-stage"],
        trace_id="trace-stage",
    )

    merge_history_id, messages = await sender.persist_reply_plan(
        db=db,  # type: ignore[arg-type]
        conversation=conversation,  # type: ignore[arg-type]
        plan=plan,
        source_user_message_ids=[],
        idempotency_key="live2d_proactive:stage",
        commit=False,
    )

    assert merge_history_id == 912
    assert len(messages) == 1
    assert db.commit_count == 0
    assert db.rollback_count == 0
    assert db.savepoint_entries == 2
    assert db.savepoint_rollbacks == 1
    assert db.flush_count == 1
