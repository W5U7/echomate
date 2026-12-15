from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.conversation.contracts import ConversationDTO, MessageDTO
from app.contracts.message import WindowEnqueueResult
from app.models.auth import User
from app.models.chat import Conversation, Message
from app.models.enums import MessageSenderType
from app.services import chat_flow_service as chat_flow_service_module
from app.services.chat_flow_service import ChatFlowService


class FakeDb:
    def __init__(self) -> None:
        self.commit_count = 0
        self.rollback_count = 0

    async def commit(self) -> None:
        self.commit_count += 1

    async def rollback(self) -> None:
        self.rollback_count += 1


class FakeWindowCache:
    def __init__(self, *, enqueue_error: Exception | None = None) -> None:
        self.started = False
        self.closed = False
        self.enqueued: list[tuple[object, int]] = []
        self.enqueue_error = enqueue_error

    async def startup(self) -> None:
        self.started = True

    async def shutdown(self) -> None:
        self.closed = True

    async def enqueue(self, command: object, *, window_seconds: int) -> WindowEnqueueResult:
        if self.enqueue_error is not None:
            raise self.enqueue_error
        self.enqueued.append((command, window_seconds))
        return WindowEnqueueResult(queued_count=len(self.enqueued), window_seconds=window_seconds)


class FakePublisher:
    def __init__(self, *, streamed_events: list[str] | None = None) -> None:
        self.closed = False
        self.published: list[tuple[int, str, dict[str, object]]] = []
        self.streamed_events = list(streamed_events or [])
        self.stream_calls: list[tuple[int, str | None]] = []

    async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
        self.published.append((user_id, event, data))

    async def stream_events(self, user_id: int, *, last_event_id: str | None = None):
        self.stream_calls.append((user_id, last_event_id))
        for event in self.streamed_events:
            yield event

    async def shutdown(self) -> None:
        self.closed = True


@pytest.mark.asyncio
async def test_enqueue_user_message_propagates_conversation_module_error() -> None:
    db = FakeDb()
    cache = FakeWindowCache()
    publisher = FakePublisher()
    user = User(id=1, account="test-user", password_hash="hash")

    async def fake_enqueue_user_message(**_: object) -> object:
        raise RuntimeError("enqueue failed")

    service = ChatFlowService(
        conversation_facade=SimpleNamespace(
            enqueue_user_message=fake_enqueue_user_message,
        ),
        window_cache=cache,  # type: ignore[arg-type]
        publisher=publisher,
    )

    with pytest.raises(RuntimeError, match="enqueue failed"):
        await service.enqueue_user_message(
            db=db,  # type: ignore[arg-type]
            current_user=user,
            character_id=10,
            raw_text="hello",
            trace_id="trace-failed",
        )
    await service.shutdown()

    assert db.commit_count == 0
    assert db.rollback_count == 0
    assert cache.enqueued == []
    assert cache.closed is True
    assert publisher.closed is True


@pytest.mark.asyncio
async def test_enqueue_user_message_generates_trace_id_when_missing() -> None:
    db = FakeDb()
    cache = FakeWindowCache()
    publisher = FakePublisher()
    user = User(id=1, account="test-user", password_hash="hash")
    conversation = Conversation(id=100, user_id=user.id, character_id=10)
    user_message = Message(
        id=501,
        conversation_id=conversation.id,
        sender_type=MessageSenderType.USER,
        content="hello",
        message_group_type="raw_user",
    )
    captured_trace_id: list[str] = []

    async def fake_enqueue_user_message(**kwargs: object) -> object:
        normalizer = kwargs["trace_id_normalizer"]
        assert callable(normalizer)
        effective_trace_id = normalizer(kwargs["trace_id"])  # type: ignore[arg-type]
        captured_trace_id.append(effective_trace_id)
        return chat_flow_service_module.QueueMessageResult(
            conversation=ConversationDTO.from_source(conversation),
            user_message=MessageDTO.from_source(user_message),
            queued_count=1,
            merge_window_seconds=0,
            request_id="request-generated-trace",
            trace_id=effective_trace_id,
        )

    service = ChatFlowService(
        conversation_facade=SimpleNamespace(
            enqueue_user_message=fake_enqueue_user_message,
        ),
        window_cache=cache,  # type: ignore[arg-type]
        publisher=publisher,
    )

    result = await service.enqueue_user_message(
        db=db,  # type: ignore[arg-type]
        current_user=user,
        character_id=conversation.character_id,
        raw_text="hello",
        trace_id=None,
    )
    await service.shutdown()

    assert isinstance(result.trace_id, str)
    assert result.trace_id
    assert captured_trace_id == [result.trace_id]


@pytest.mark.asyncio
async def test_enqueue_live2d_proactive_message_propagates_module_error() -> None:
    db = FakeDb()
    cache = FakeWindowCache()
    publisher = FakePublisher()
    user = User(id=1, account="test-user", password_hash="hash")

    async def fail_enqueue(**kwargs: object) -> object:
        raise RuntimeError("generation enqueue failed")

    service = ChatFlowService(
        proactive_use_cases=SimpleNamespace(
            enqueue_live2d_proactive_message=fail_enqueue,
        ),
        window_cache=cache,  # type: ignore[arg-type]
        publisher=publisher,
    )

    with pytest.raises(RuntimeError, match="generation enqueue failed"):
        await service.enqueue_live2d_proactive_message(
            db=db,  # type: ignore[arg-type]
            current_user=user,
            character_id=10,
            topic=None,
            trace_id=None,
        )
    await service.shutdown()

    assert db.commit_count == 0
    assert db.rollback_count == 0
    assert cache.closed is True
    assert publisher.closed is True


@pytest.mark.asyncio
async def test_preflight_live2d_proactive_message_propagates_module_error() -> None:
    db = FakeDb()
    cache = FakeWindowCache()
    publisher = FakePublisher()
    user = User(id=1, account="test-user", password_hash="hash")

    async def fail_preflight(**kwargs: object) -> object:
        raise RuntimeError("preflight failed")

    service = ChatFlowService(
        proactive_use_cases=SimpleNamespace(
            preflight_live2d_proactive_message=fail_preflight,
        ),
        window_cache=cache,  # type: ignore[arg-type]
        publisher=publisher,
    )

    with pytest.raises(RuntimeError, match="preflight failed"):
        await service.preflight_live2d_proactive_message(
            db=db,  # type: ignore[arg-type]
            current_user=user,
            character_id=10,
            candidate_id="candidate-existing",
        )
    await service.shutdown()

    assert db.commit_count == 0
    assert db.rollback_count == 0
    assert cache.closed is True
    assert publisher.closed is True


@pytest.mark.asyncio
async def test_startup_is_idempotent_and_shutdown_preserves_resource_order() -> None:
    lifecycle: list[str] = []

    class OrderedWindowCache(FakeWindowCache):
        def __init__(self) -> None:
            super().__init__()
            self.start_count = 0

        async def startup(self) -> None:
            self.start_count += 1
            lifecycle.append("window_startup")

        async def shutdown(self) -> None:
            lifecycle.append("window_shutdown")
            await super().shutdown()

    class OrderedPublisher(FakePublisher):
        async def shutdown(self) -> None:
            lifecycle.append("publisher_shutdown")
            await super().shutdown()

    window_cache = OrderedWindowCache()
    publisher = OrderedPublisher()
    service = ChatFlowService(window_cache=window_cache, publisher=publisher)

    await service.startup()
    await service.startup()

    assert service._running is True
    assert window_cache.start_count == 1

    await service.shutdown()

    assert service._running is False
    assert lifecycle == ["window_startup", "publisher_shutdown", "window_shutdown"]


@pytest.mark.asyncio
async def test_stream_events_delegates_cursor_and_preserves_async_generator() -> None:
    window_cache = FakeWindowCache()
    publisher = FakePublisher(streamed_events=["event-one", "event-two"])
    service = ChatFlowService(window_cache=window_cache, publisher=publisher)

    events = [
        event
        async for event in service.stream_events(
            7,
            last_event_id="123-4",
        )
    ]

    assert events == ["event-one", "event-two"]
    assert publisher.stream_calls == [(7, "123-4")]
    assert publisher.closed is False

    await service.shutdown()

    assert publisher.closed is True
