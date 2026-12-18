"""普通用户消息持久化与 Redis 入队的行为契约。"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.conversation.application import _transaction as transaction
from app.conversation.application import message_enqueue
from app.conversation.contracts import ConversationDTO, MessageDTO
from app.core.errors import AppError, NotFoundError, ValidationError
from app.db.database import import_models
from app.message.factory.inbound_factory import InboundMessageFactory
from app.contracts.message import WindowEnqueueResult
from app.models.chat import Conversation, Message
from app.models.enums import MessageSenderType


import_models()


DEFAULT_RELOAD = object()


class RecordingDb:
    def __init__(self, events: list[str], *, commit_error: Exception | None = None) -> None:
        self.events = events
        self.commit_error = commit_error
        self.commit_count = 0
        self.rollback_count = 0

    async def commit(self) -> None:
        self.events.append("commit")
        self.commit_count += 1
        if self.commit_error is not None:
            raise self.commit_error

    async def rollback(self) -> None:
        self.events.append("rollback")
        self.rollback_count += 1


class TrackingMessageFactory:
    def __init__(self, events: list[str]) -> None:
        self.events = events
        self.delegate = InboundMessageFactory()

    def create(self, **kwargs: object):  # type: ignore[no-untyped-def]
        self.events.append("factory")
        return self.delegate.create(**kwargs)  # type: ignore[arg-type]


class TrackingWindowCache:
    def __init__(self, events: list[str], *, error: Exception | None = None) -> None:
        self.events = events
        self.error = error
        self.attempted: list[tuple[object, int]] = []
        self.enqueued: list[tuple[object, int]] = []

    async def enqueue(self, command: object, *, window_seconds: int) -> WindowEnqueueResult:
        self.events.append("redis_enqueue")
        self.attempted.append((command, window_seconds))
        if self.error is not None:
            raise self.error
        self.enqueued.append((command, window_seconds))
        return WindowEnqueueResult(queued_count=2, window_seconds=window_seconds)


def install_enqueue_dependencies(
    monkeypatch: pytest.MonkeyPatch,
    *,
    events: list[str],
    conversation: Conversation,
    user_message: Message,
    created: bool,
    owner_error: Exception | None = None,
    reload_result: Conversation | None | object = DEFAULT_RELOAD,
) -> None:
    async def fake_get_owned_character(*, db: object, user_id: int, character_id: int) -> object:
        assert user_id == conversation.user_id
        assert character_id == conversation.character_id
        events.append("owner")
        if owner_error is not None:
            raise owner_error
        return object()

    async def fake_get_or_create_conversation(
        *,
        db: object,
        user_id: int,
        character_id: int,
        channel: str,
    ) -> tuple[Conversation, bool]:
        assert user_id == conversation.user_id
        assert character_id == conversation.character_id
        assert channel == "chat"
        events.append("conversation")
        return conversation, created

    async def fake_get_profile_by_character_id(*, db: object, character_id: int) -> object:
        assert character_id == conversation.character_id
        events.append("profile")
        return SimpleNamespace(reply_strategy={"merge": "test"})

    async def fake_create_message(
        *,
        db: object,
        conversation_id: int,
        sender_type: MessageSenderType,
        content: str,
        message_group_type: str,
    ) -> Message:
        assert conversation_id == conversation.id
        assert sender_type == MessageSenderType.USER
        assert content == "hello"
        assert message_group_type == "raw_user"
        events.append("create_message")
        return user_message

    effective_reload_result = conversation if reload_result is DEFAULT_RELOAD else reload_result

    async def fake_get_conversation_by_id(*, db: object, conversation_id: int) -> Conversation | None:
        assert conversation_id == conversation.id
        events.append("reload")
        return effective_reload_result if isinstance(effective_reload_result, Conversation) else None

    real_update_summary = message_enqueue.update_conversation_last_message

    def track_update_summary(target: Conversation, content: str) -> None:
        events.append("update_summary")
        real_update_summary(target, content)

    monkeypatch.setattr(message_enqueue, "assert_character_owned", fake_get_owned_character)
    monkeypatch.setattr(message_enqueue, "get_or_create_conversation", fake_get_or_create_conversation)
    monkeypatch.setattr(message_enqueue, "get_profile_by_character_id", fake_get_profile_by_character_id)
    monkeypatch.setattr(message_enqueue, "create_message", fake_create_message)
    monkeypatch.setattr(message_enqueue, "update_conversation_last_message", track_update_summary)
    monkeypatch.setattr(transaction, "get_conversation_by_id", fake_get_conversation_by_id)


def make_trace_normalizer(events: list[str]) -> Callable[[str | None], str]:
    def normalize(value: str | None) -> str:
        events.append("trace")
        normalized = value.strip() if isinstance(value, str) else ""
        return normalized or "generated-trace"

    return normalize


def make_merge_window_resolver(events: list[str]) -> Callable[[object | None], int]:
    def resolve(reply_strategy: object | None) -> int:
        assert reply_strategy == {"merge": "test"}
        events.append("resolve_window")
        return 0

    return resolve


@pytest.mark.parametrize("created", (False, True))
async def test_enqueue_user_message_preserves_effect_order_and_single_outer_commit(
    monkeypatch: pytest.MonkeyPatch,
    created: bool,
) -> None:
    events: list[str] = []
    db = RecordingDb(events)
    conversation = Conversation(id=100, user_id=1, character_id=10, channel="chat")
    user_message = Message(
        id=501,
        conversation_id=conversation.id,
        sender_type=MessageSenderType.USER,
        content="hello",
        message_group_type="raw_user",
        created_at=datetime(2026, 7, 10, 12, 0, tzinfo=timezone.utc),
    )
    cache = TrackingWindowCache(events)
    install_enqueue_dependencies(
        monkeypatch,
        events=events,
        conversation=conversation,
        user_message=user_message,
        created=created,
    )

    result = await message_enqueue.enqueue_user_message(
        db=db,  # type: ignore[arg-type]
        user_id=1,
        character_id=10,
        raw_text=" hello ",
        trace_id=" trace-service ",
        message_factory=TrackingMessageFactory(events),  # type: ignore[arg-type]
        window_cache=cache,  # type: ignore[arg-type]
        trace_id_normalizer=make_trace_normalizer(events),
        merge_window_resolver=make_merge_window_resolver(events),
    )

    assert events == [
        "owner",
        "conversation",
        "trace",
        "factory",
        "profile",
        "resolve_window",
        "create_message",
        "update_summary",
        "commit",
        "redis_enqueue",
        "reload",
    ]
    assert db.commit_count == 1
    assert db.rollback_count == 0
    assert conversation.last_message_content == "hello"
    assert isinstance(result.conversation, ConversationDTO)
    assert result.conversation.id == conversation.id
    assert isinstance(result.user_message, MessageDTO)
    assert result.user_message.id == user_message.id
    assert result.queued_count == 2
    assert result.merge_window_seconds == 0
    assert result.trace_id == "trace-service"
    command, window_seconds = cache.enqueued[0]
    assert window_seconds == 0
    assert command.user_message_id == user_message.id
    assert command.raw_text == " hello "
    assert command.normalized_text == "hello"
    assert command.trace_id == result.trace_id
    assert result.request_id == command.request_id


async def test_enqueue_user_message_propagates_redis_failure_after_db_commit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    error = RuntimeError("redis failed")
    db = RecordingDb(events)
    conversation = Conversation(id=100, user_id=1, character_id=10, channel="chat")
    user_message = Message(id=501, conversation_id=100, sender_type=MessageSenderType.USER, content="hello")
    cache = TrackingWindowCache(events, error=error)
    install_enqueue_dependencies(
        monkeypatch,
        events=events,
        conversation=conversation,
        user_message=user_message,
        created=True,
    )

    with pytest.raises(RuntimeError, match="redis failed"):
        await message_enqueue.enqueue_user_message(
            db=db,  # type: ignore[arg-type]
            user_id=1,
            character_id=10,
            raw_text="hello",
            trace_id="trace",
            message_factory=TrackingMessageFactory(events),  # type: ignore[arg-type]
            window_cache=cache,  # type: ignore[arg-type]
            trace_id_normalizer=make_trace_normalizer(events),
            merge_window_resolver=make_merge_window_resolver(events),
        )

    assert cache.attempted
    assert db.commit_count == 1
    assert db.rollback_count == 0
    assert events[-2:] == ["commit", "redis_enqueue"]
    assert "reload" not in events


async def test_enqueue_user_message_rolls_back_without_touching_redis_when_commit_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    error = RuntimeError("commit failed")
    db = RecordingDb(events, commit_error=error)
    conversation = Conversation(id=100, user_id=1, character_id=10, channel="chat")
    user_message = Message(id=501, conversation_id=100, sender_type=MessageSenderType.USER, content="hello")
    cache = TrackingWindowCache(events)
    install_enqueue_dependencies(
        monkeypatch,
        events=events,
        conversation=conversation,
        user_message=user_message,
        created=False,
    )

    with pytest.raises(RuntimeError, match="commit failed"):
        await message_enqueue.enqueue_user_message(
            db=db,  # type: ignore[arg-type]
            user_id=1,
            character_id=10,
            raw_text="hello",
            trace_id="trace",
            message_factory=TrackingMessageFactory(events),  # type: ignore[arg-type]
            window_cache=cache,  # type: ignore[arg-type]
            trace_id_normalizer=make_trace_normalizer(events),
            merge_window_resolver=make_merge_window_resolver(events),
        )

    assert cache.attempted == []
    assert cache.enqueued == []
    assert db.commit_count == 1
    assert db.rollback_count == 1
    assert events[-2:] == ["commit", "rollback"]
    assert "reload" not in events


async def test_enqueue_user_message_rejects_whitespace_before_persist_and_enqueue(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = RecordingDb(events)
    conversation = Conversation(id=100, user_id=1, character_id=10, channel="chat")
    user_message = Message(id=501, conversation_id=100, sender_type=MessageSenderType.USER, content="hello")
    cache = TrackingWindowCache(events)
    install_enqueue_dependencies(
        monkeypatch,
        events=events,
        conversation=conversation,
        user_message=user_message,
        created=False,
    )

    with pytest.raises(ValidationError) as exc_info:
        await message_enqueue.enqueue_user_message(
            db=db,  # type: ignore[arg-type]
            user_id=1,
            character_id=10,
            raw_text="   ",
            trace_id=None,
            message_factory=TrackingMessageFactory(events),  # type: ignore[arg-type]
            window_cache=cache,  # type: ignore[arg-type]
            trace_id_normalizer=make_trace_normalizer(events),
            merge_window_resolver=make_merge_window_resolver(events),
        )

    assert exc_info.value.code == "EMPTY_MESSAGE"
    assert events == ["owner", "conversation", "trace", "factory"]
    assert cache.attempted == []
    assert db.commit_count == 0
    assert db.rollback_count == 0


async def test_enqueue_user_message_stops_after_character_ownership_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    error = NotFoundError("character missing")
    db = RecordingDb(events)
    conversation = Conversation(id=100, user_id=1, character_id=10, channel="chat")
    user_message = Message(id=501, conversation_id=100, sender_type=MessageSenderType.USER, content="hello")
    cache = TrackingWindowCache(events)
    install_enqueue_dependencies(
        monkeypatch,
        events=events,
        conversation=conversation,
        user_message=user_message,
        created=False,
        owner_error=error,
    )

    with pytest.raises(NotFoundError):
        await message_enqueue.enqueue_user_message(
            db=db,  # type: ignore[arg-type]
            user_id=1,
            character_id=10,
            raw_text="hello",
            trace_id="trace",
            message_factory=TrackingMessageFactory(events),  # type: ignore[arg-type]
            window_cache=cache,  # type: ignore[arg-type]
            trace_id_normalizer=make_trace_normalizer(events),
            merge_window_resolver=make_merge_window_resolver(events),
        )

    assert events == ["owner"]
    assert cache.attempted == []
    assert db.commit_count == 0
    assert db.rollback_count == 0


async def test_enqueue_user_message_does_not_rollback_when_reload_fails_after_commit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = RecordingDb(events)
    conversation = Conversation(id=100, user_id=1, character_id=10, channel="chat")
    user_message = Message(id=501, conversation_id=100, sender_type=MessageSenderType.USER, content="hello")
    cache = TrackingWindowCache(events)
    install_enqueue_dependencies(
        monkeypatch,
        events=events,
        conversation=conversation,
        user_message=user_message,
        created=False,
        reload_result=None,
    )

    with pytest.raises(AppError) as exc_info:
        await message_enqueue.enqueue_user_message(
            db=db,  # type: ignore[arg-type]
            user_id=1,
            character_id=10,
            raw_text="hello",
            trace_id="trace",
            message_factory=TrackingMessageFactory(events),  # type: ignore[arg-type]
            window_cache=cache,  # type: ignore[arg-type]
            trace_id_normalizer=make_trace_normalizer(events),
            merge_window_resolver=make_merge_window_resolver(events),
        )

    assert exc_info.value.code == "CONVERSATION_RELOAD_FAILED"
    assert len(cache.enqueued) == 1
    assert db.commit_count == 1
    assert db.rollback_count == 0
    assert events[-3:] == ["commit", "redis_enqueue", "reload"]
