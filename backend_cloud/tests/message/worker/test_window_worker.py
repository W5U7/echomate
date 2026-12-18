from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.contracts.runtime import RuntimeReplyResult
from app.llm_gateway.public import LLMTimeoutError
from app.message.application.event_stream import MessageEventStream
from app.contracts.message import (
    ChunkTimingConfig,
    InboundUserMessageCommand,
    MessageWindowCache,
    PendingMessageBatch,
    ReplyChunkPlan,
    WindowEnqueueResult,
)
from app.message.sender import message_sender as message_sender_module
from app.message.sender.message_sender import MessageSender
from app.message.worker import window_worker as window_worker_module
from app.message.worker.window_worker import MessageWindowWorker
from app.models.enums import MergeHistoryStatus, MessageSenderType
from app.character_config.public import default_reply_strategy_for_persist


def make_command(text: str = "你好") -> InboundUserMessageCommand:
    return InboundUserMessageCommand(
        user_id=1,
        character_id=10,
        conversation_id=100,
        user_message_id=501,
        raw_text=text,
        normalized_text=text.strip(),
        request_id=uuid4().hex,
        trace_id="trace-test",
        received_at=datetime.now(timezone.utc),
    )


def make_reply_strategy_with_zero_chunk_delay() -> dict[str, object]:
    strategy = default_reply_strategy_for_persist()
    strategy["chunk_timing"] = {
        "seconds_per_char": 0.0,
        "min_delay_seconds": 0.0,
        "max_delay_seconds": 0.0,
    }
    return strategy


def make_batch() -> PendingMessageBatch:
    command = make_command()
    return PendingMessageBatch(
        user_id=command.user_id,
        character_id=command.character_id,
        conversation_id=command.conversation_id or 100,
        request_ids=[command.request_id],
        messages=[command],
        merged_text=command.normalized_text,
        window_started_at=command.received_at,
        window_closed_at=datetime.now(timezone.utc),
        trace_id=command.trace_id,
    )


class FakeWindowCache(MessageWindowCache):
    def __init__(
        self,
        batches: list[PendingMessageBatch] | None = None,
        *,
        pop_error: Exception | None = None,
        requeue_error: Exception | None = None,
    ) -> None:
        self.batches = batches or []
        self.pop_error = pop_error
        self.requeue_error = requeue_error
        self.started = False
        self.closed = False
        self.requeued: list[tuple[PendingMessageBatch, int]] = []
        self.pop_limits: list[int] = []

    async def enqueue(
        self,
        command: InboundUserMessageCommand,
        *,
        window_seconds: int,
    ) -> WindowEnqueueResult:
        return WindowEnqueueResult(queued_count=1, window_seconds=window_seconds)

    async def pop_due_batches(self, *, limit: int = 20) -> list[PendingMessageBatch]:
        self.pop_limits.append(limit)
        if self.pop_error is not None:
            raise self.pop_error
        due = self.batches[:limit]
        self.batches = self.batches[limit:]
        return due

    async def requeue_batch(
        self,
        batch: PendingMessageBatch,
        *,
        window_seconds: int,
    ) -> None:
        if self.requeue_error is not None:
            raise self.requeue_error
        self.requeued.append((batch, window_seconds))

    async def startup(self) -> None:
        self.started = True

    async def shutdown(self) -> None:
        self.closed = True


class FakePublisher:
    def __init__(self) -> None:
        self.closed = False
        self.published: list[tuple[int, str, dict[str, object]]] = []

    async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
        self.published.append((user_id, event, data))

    async def shutdown(self) -> None:
        self.closed = True


class FailingSessionContext:
    async def __aenter__(self) -> object:
        raise RuntimeError("session failed")

    async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
        return None


class WorkingSessionContext:
    session = object()

    async def __aenter__(self) -> object:
        return self.session

    async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
        return None


class CommitSession:
    def __init__(self) -> None:
        self.commit_count = 0

    async def commit(self) -> None:
        self.commit_count += 1


class CommitSessionContext:
    session = CommitSession()

    async def __aenter__(self) -> CommitSession:
        return self.session

    async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
        return None


class FakeProcessor:
    def __init__(self) -> None:
        self.seen_batches: list[PendingMessageBatch] = []
        self.fail_if_called = False

    async def prepare_turn(self, batch: PendingMessageBatch, *, db: object) -> object:
        if self.fail_if_called:
            raise AssertionError("processor should not be called")
        assert db is WorkingSessionContext.session
        self.seen_batches.append(batch)
        return object()

    async def generate_turn(self, batch: PendingMessageBatch, *, prompt_assembly: object) -> object:
        _ = prompt_assembly
        return SimpleNamespace(
            user_id=batch.user_id,
            character_id=batch.character_id,
            conversation_id=batch.conversation_id,
            merged_user_content=batch.merged_text,
            full_reply_text="reply",
            sanitized_reply_text="reply",
            emotion="happy",
            request_ids=batch.request_ids,
            trace_id=batch.trace_id,
            runtime_result=None,
        )

    async def save_prompt_report(self, batch: PendingMessageBatch, *, processed: object, db: object) -> None:
        _ = batch, processed, db


class FakeChunker:
    def __init__(self) -> None:
        self.received_processed: object | None = None
        self.received_timing: ChunkTimingConfig | None = None
        self.plan: ReplyChunkPlan | None = None

    def build_plan(self, processed: object, *, timing: ChunkTimingConfig) -> ReplyChunkPlan:
        self.received_processed = processed
        self.received_timing = timing
        self.plan = ReplyChunkPlan(
            user_id=processed.user_id,
            character_id=processed.character_id,
            conversation_id=processed.conversation_id,
            merged_user_content=processed.merged_user_content,
            full_reply_text=processed.full_reply_text,
            sanitized_reply_text=processed.sanitized_reply_text,
            emotion=processed.emotion,
            chunk_list=["reply"],
            chunk_count=1,
            chunk_strategy="fake",
            timing=timing,
            request_ids=processed.request_ids,
            trace_id=processed.trace_id,
        )
        return self.plan


class FakeSender:
    def __init__(self) -> None:
        self.calls: list[dict[str, object]] = []
        self.existing_calls: list[dict[str, object]] = []

    async def persist_reply_plan(
        self,
        *,
        db: object,
        conversation: object,
        plan: ReplyChunkPlan,
        source_user_message_ids: list[int],
    ) -> tuple[int, list[object]]:
        self.calls.append(
            {
                "db": db,
                "conversation": conversation,
                "plan": plan,
                "source_user_message_ids": source_user_message_ids,
            }
        )
        return 900, []

    async def publish_reply_events(
        self,
        *,
        plan: ReplyChunkPlan,
        merge_history_id: int,
        assistant_messages: list[object],
        extra_event_fields: dict[str, object] | None = None,
    ) -> None:
        _ = plan, merge_history_id, assistant_messages, extra_event_fields

    async def send_existing_reply(
        self,
        *,
        user_id: int,
        character_id: int,
        conversation_id: int,
        request_ids: list[str],
        trace_id: str | None,
        merge_history_id: int,
        assistant_messages: list[object],
        timing: ChunkTimingConfig | None = None,
    ) -> tuple[int, list[object]]:
        self.existing_calls.append(
            {
                "user_id": user_id,
                "character_id": character_id,
                "conversation_id": conversation_id,
                "request_ids": request_ids,
                "trace_id": trace_id,
                "merge_history_id": merge_history_id,
                "assistant_messages": assistant_messages,
                "timing": timing,
            }
        )
        return merge_history_id, assistant_messages


class FakeHistoryCompressor:
    def __init__(self, *, compressed: bool = False) -> None:
        self.compressed = compressed
        self.calls: list[dict[str, object]] = []

    async def compress_if_needed_with_short_transactions(self, **kwargs: object) -> object:
        self.calls.append(kwargs)
        return SimpleNamespace(compressed=self.compressed, compressed_turn_count=1 if self.compressed else 0)


class FakeMemoryCaptureDispatcher:
    def __init__(self, *, sender: FakeSender | None = None) -> None:
        self.sender = sender
        self.calls: list[dict[str, object]] = []
        self.closed = False

    def dispatch_turn(
        self,
        *,
        batch: PendingMessageBatch,
        runtime_result: RuntimeReplyResult,
    ) -> object:
        if self.sender is not None:
            assert self.sender.calls
        self.calls.append({"batch": batch, "runtime_result": runtime_result})
        return object()

    async def shutdown(self) -> None:
        self.closed = True


def make_message_window_worker(**dependencies: object) -> MessageWindowWorker:
    """构造只使用 Fake LLM 分支依赖的 Message Window Worker。"""
    dependencies.setdefault("processor", FakeProcessor())
    dependencies.setdefault("history_compressor", FakeHistoryCompressor())
    dependencies.setdefault("memory_capture_dispatcher", FakeMemoryCaptureDispatcher())
    return MessageWindowWorker(**dependencies)  # type: ignore[arg-type]


def make_runtime_result(text: str = "reply") -> RuntimeReplyResult:
    return RuntimeReplyResult(
        raw_output_text=text,
        visible_text=text,
        emotion="calm",
    )


@pytest.mark.asyncio
async def test_startup_and_shutdown_manage_dependencies() -> None:
    cache = FakeWindowCache()
    publisher = FakePublisher()
    worker = make_message_window_worker(window_cache=cache, publisher=publisher)  # type: ignore[arg-type]

    await worker.startup()
    await worker.shutdown()

    assert cache.started is True
    assert cache.closed is True
    assert publisher.closed is True


@pytest.mark.asyncio
async def test_poll_once_schedules_due_batches() -> None:
    batch = make_batch()
    cache = FakeWindowCache([batch])
    publisher = FakePublisher()
    worker = make_message_window_worker(window_cache=cache, publisher=publisher)  # type: ignore[arg-type]
    processed = asyncio.Event()
    seen_batches: list[PendingMessageBatch] = []

    async def fake_process_due_batch(item: PendingMessageBatch) -> None:
        seen_batches.append(item)
        processed.set()

    worker.process_due_batch = fake_process_due_batch  # type: ignore[method-assign]

    count = await worker.poll_once()
    await asyncio.wait_for(processed.wait(), timeout=1)
    await worker.shutdown()

    assert count == 1
    assert seen_batches == [batch]


@pytest.mark.asyncio
async def test_poll_once_respects_global_concurrency_limit() -> None:
    batches = [make_batch(), make_batch(), make_batch()]
    cache = FakeWindowCache(batches)
    publisher = FakePublisher()
    worker = make_message_window_worker(
        window_cache=cache,
        publisher=publisher,  # type: ignore[arg-type]
        max_concurrency=2,
    )
    release = asyncio.Event()
    two_started = asyncio.Event()
    seen_batches: list[PendingMessageBatch] = []

    async def fake_process_due_batch(item: PendingMessageBatch) -> None:
        seen_batches.append(item)
        if len(seen_batches) == 2:
            two_started.set()
        await release.wait()

    worker.process_due_batch = fake_process_due_batch  # type: ignore[method-assign]

    first_count = await worker.poll_once()
    await asyncio.wait_for(two_started.wait(), timeout=1)
    second_count = await worker.poll_once()

    assert first_count == 2
    assert second_count == 0
    assert len(cache.batches) == 1
    assert cache.pop_limits == [2]

    release.set()
    await asyncio.gather(*list(worker._tasks))
    third_count = await worker.poll_once()
    await worker.shutdown()

    assert third_count == 1
    assert len(seen_batches) == 3
    assert cache.pop_limits == [2, 2]


@pytest.mark.asyncio
async def test_shutdown_waits_for_active_batch_within_grace_period() -> None:
    batch = make_batch()
    cache = FakeWindowCache([batch])
    publisher = FakePublisher()
    worker = make_message_window_worker(
        window_cache=cache,
        publisher=publisher,  # type: ignore[arg-type]
        shutdown_grace_seconds=1,
    )
    started = asyncio.Event()
    finish = asyncio.Event()
    cancelled = False

    async def fake_process_due_batch(_: PendingMessageBatch) -> None:
        nonlocal cancelled
        started.set()
        try:
            await finish.wait()
        except asyncio.CancelledError:
            cancelled = True
            raise

    worker.process_due_batch = fake_process_due_batch  # type: ignore[method-assign]

    await worker.poll_once()
    await asyncio.wait_for(started.wait(), timeout=1)
    shutdown_task = asyncio.create_task(worker.shutdown())
    await asyncio.sleep(0)

    assert shutdown_task.done() is False
    finish.set()
    await asyncio.wait_for(shutdown_task, timeout=1)

    assert cancelled is False
    assert cache.requeued == []
    assert cache.closed is True
    assert publisher.closed is True


@pytest.mark.asyncio
async def test_shutdown_requeues_batch_cancelled_after_grace_timeout() -> None:
    batch = make_batch()
    cache = FakeWindowCache([batch])
    publisher = FakePublisher()
    entered_session = asyncio.Event()
    block_session = asyncio.Event()

    class BlockingSessionContext:
        async def __aenter__(self) -> object:
            entered_session.set()
            await block_session.wait()
            return object()

        async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
            return None

    worker = make_message_window_worker(
        window_cache=cache,
        publisher=publisher,  # type: ignore[arg-type]
        session_factory=BlockingSessionContext,
        shutdown_grace_seconds=0,
    )

    await worker.poll_once()
    await asyncio.wait_for(entered_session.wait(), timeout=1)
    await worker.shutdown()

    assert cache.requeued == [(batch, 0)]
    assert batch.retry_count == 0
    assert publisher.published == []
    assert cache.closed is True
    assert publisher.closed is True


@pytest.mark.asyncio
async def test_shutdown_recovers_claimed_batch_cancelled_before_processing_starts() -> None:
    batch = make_batch()
    cache = FakeWindowCache([batch])
    publisher = FakePublisher()
    worker = make_message_window_worker(
        window_cache=cache,
        publisher=publisher,  # type: ignore[arg-type]
        max_concurrency=1,
        shutdown_grace_seconds=0,
    )
    await worker._concurrency_semaphore.acquire()

    try:
        assert await worker.poll_once() == 1
        await asyncio.sleep(0)
        await worker.shutdown()
    finally:
        worker._concurrency_semaphore.release()

    assert cache.requeued == [(batch, 0)]
    assert batch.retry_count == 0


@pytest.mark.asyncio
async def test_poll_once_raises_when_pop_fails() -> None:
    cache = FakeWindowCache(pop_error=RuntimeError("redis failed"))
    publisher = FakePublisher()
    worker = make_message_window_worker(window_cache=cache, publisher=publisher)  # type: ignore[arg-type]

    with pytest.raises(RuntimeError, match="redis failed"):
        await worker.poll_once()
    await worker.shutdown()


@pytest.mark.asyncio
async def test_process_due_batch_runs_processor_chunker_and_sender(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    batch = make_batch()
    cache = FakeWindowCache()
    publisher = FakePublisher()
    processor = FakeProcessor()
    chunker = FakeChunker()
    sender = FakeSender()
    history_compressor = FakeHistoryCompressor()
    conversation = SimpleNamespace(
        id=batch.conversation_id,
        user_id=batch.user_id,
        character_id=batch.character_id,
    )
    profile = SimpleNamespace(reply_strategy=make_reply_strategy_with_zero_chunk_delay())

    async def fake_get_profile_by_character_id(*, db: object, character_id: int) -> object:
        assert db is WorkingSessionContext.session
        assert character_id == batch.character_id
        return profile

    async def fake_get_conversation_by_id(*, db: object, conversation_id: int) -> object:
        assert db is WorkingSessionContext.session
        assert conversation_id == batch.conversation_id
        return conversation

    async def fake_get_completed_merge_history_by_source_user_message_ids(**kwargs: object) -> object | None:
        assert kwargs["source_user_message_ids"] == [501]
        return None

    monkeypatch.setattr(window_worker_module, "get_profile_by_character_id", fake_get_profile_by_character_id)
    monkeypatch.setattr(window_worker_module, "get_conversation_by_id", fake_get_conversation_by_id)
    monkeypatch.setattr(
        window_worker_module,
        "get_completed_merge_history_by_source_user_message_ids",
        fake_get_completed_merge_history_by_source_user_message_ids,
    )

    worker = make_message_window_worker(
        window_cache=cache,
        publisher=publisher,  # type: ignore[arg-type]
        processor=processor,  # type: ignore[arg-type]
        chunker=chunker,  # type: ignore[arg-type]
        sender=sender,  # type: ignore[arg-type]
        history_compressor=history_compressor,  # type: ignore[arg-type]
        session_factory=WorkingSessionContext,
    )

    await worker.process_due_batch(batch)
    await worker.shutdown()

    assert processor.seen_batches == [batch]
    assert chunker.received_timing is not None
    assert chunker.received_timing.max_delay_seconds == 0
    assert len(sender.calls) == 1
    assert sender.existing_calls == []
    assert sender.calls[0]["db"] is WorkingSessionContext.session
    assert sender.calls[0]["conversation"] == conversation
    assert sender.calls[0]["plan"] == chunker.plan
    assert sender.calls[0]["source_user_message_ids"] == [501]
    assert history_compressor.calls == [
        {
            "session_factory": WorkingSessionContext,
            "conversation_id": batch.conversation_id,
            "character_id": batch.character_id,
            "user_id": batch.user_id,
            "trace_id": batch.trace_id,
        }
    ]
    assert cache.requeued == []
    assert publisher.published == []


@pytest.mark.asyncio
async def test_process_due_batch_dispatches_memory_capture_after_reply_is_sent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    batch = make_batch()
    cache = FakeWindowCache()
    publisher = FakePublisher()
    runtime_result = make_runtime_result("[internal] reply")
    chunker = FakeChunker()
    sender = FakeSender()
    memory_capture_dispatcher = FakeMemoryCaptureDispatcher(sender=sender)
    conversation = SimpleNamespace(
        id=batch.conversation_id,
        user_id=batch.user_id,
        character_id=batch.character_id,
    )

    class RuntimeProcessor:
        async def prepare_turn(self, item: PendingMessageBatch, *, db: object) -> object:
            assert item is batch
            assert db is WorkingSessionContext.session
            return object()

        async def generate_turn(self, item: PendingMessageBatch, *, prompt_assembly: object) -> object:
            _ = prompt_assembly
            return SimpleNamespace(
                user_id=item.user_id,
                character_id=item.character_id,
                conversation_id=item.conversation_id,
                merged_user_content=item.merged_text,
                full_reply_text="reply",
                sanitized_reply_text="reply",
                emotion="happy",
                request_ids=item.request_ids,
                trace_id=item.trace_id,
                runtime_result=runtime_result,
            )

        async def save_prompt_report(self, item: PendingMessageBatch, *, processed: object, db: object) -> None:
            _ = item, processed, db

    async def fake_get_profile_by_character_id(**_: object) -> object:
        return SimpleNamespace(reply_strategy=make_reply_strategy_with_zero_chunk_delay())

    async def fake_get_conversation_by_id(**kwargs: object) -> object:
        assert kwargs["conversation_id"] == batch.conversation_id
        return conversation

    async def fake_get_completed_merge_history_by_source_user_message_ids(**_: object) -> object | None:
        return None

    monkeypatch.setattr(window_worker_module, "get_profile_by_character_id", fake_get_profile_by_character_id)
    monkeypatch.setattr(window_worker_module, "get_conversation_by_id", fake_get_conversation_by_id)
    monkeypatch.setattr(
        window_worker_module,
        "get_completed_merge_history_by_source_user_message_ids",
        fake_get_completed_merge_history_by_source_user_message_ids,
    )

    worker = make_message_window_worker(
        window_cache=cache,
        publisher=publisher,  # type: ignore[arg-type]
        processor=RuntimeProcessor(),  # type: ignore[arg-type]
        chunker=chunker,  # type: ignore[arg-type]
        sender=sender,  # type: ignore[arg-type]
        history_compressor=FakeHistoryCompressor(),  # type: ignore[arg-type]
        memory_capture_dispatcher=memory_capture_dispatcher,  # type: ignore[arg-type]
        session_factory=WorkingSessionContext,
    )

    await worker.process_due_batch(batch)
    await worker.shutdown()

    captured_result = memory_capture_dispatcher.calls[0]["runtime_result"]
    assert captured_result.visible_text == "reply"
    assert runtime_result.visible_text == "[internal] reply"
    assert memory_capture_dispatcher.closed is True


@pytest.mark.asyncio
async def test_process_due_batch_reuses_existing_merge_history_without_processor(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    batch = make_batch()
    cache = FakeWindowCache()
    publisher = FakePublisher()
    processor = FakeProcessor()
    processor.fail_if_called = True
    chunker = FakeChunker()
    sender = FakeSender()
    existing_merge_history = SimpleNamespace(id=900)
    existing_messages = [SimpleNamespace(id=701, content="cached reply")]
    profile = SimpleNamespace(reply_strategy=make_reply_strategy_with_zero_chunk_delay())

    async def fake_get_completed_merge_history_by_source_user_message_ids(**kwargs: object) -> object:
        assert kwargs["conversation_id"] == batch.conversation_id
        assert kwargs["source_user_message_ids"] == [501]
        return existing_merge_history

    async def fake_list_assistant_messages_by_merge_history_id(**kwargs: object) -> list[object]:
        assert kwargs["merge_history_id"] == 900
        return existing_messages

    async def fake_get_profile_by_character_id(**kwargs: object) -> object:
        assert kwargs["character_id"] == batch.character_id
        return profile

    monkeypatch.setattr(
        window_worker_module,
        "get_completed_merge_history_by_source_user_message_ids",
        fake_get_completed_merge_history_by_source_user_message_ids,
    )
    monkeypatch.setattr(
        window_worker_module,
        "list_assistant_messages_by_merge_history_id",
        fake_list_assistant_messages_by_merge_history_id,
    )
    monkeypatch.setattr(window_worker_module, "get_profile_by_character_id", fake_get_profile_by_character_id)

    worker = make_message_window_worker(
        window_cache=cache,
        publisher=publisher,  # type: ignore[arg-type]
        processor=processor,  # type: ignore[arg-type]
        chunker=chunker,  # type: ignore[arg-type]
        sender=sender,  # type: ignore[arg-type]
        session_factory=WorkingSessionContext,
    )

    await worker.process_due_batch(batch)
    await worker.shutdown()

    assert processor.seen_batches == []
    assert chunker.received_processed is None
    assert sender.calls == []
    assert len(sender.existing_calls) == 1
    assert sender.existing_calls[0]["merge_history_id"] == 900
    assert sender.existing_calls[0]["assistant_messages"] == existing_messages
    timing = sender.existing_calls[0]["timing"]
    assert isinstance(timing, ChunkTimingConfig)
    assert timing.max_delay_seconds == 0
    assert cache.requeued == []


@pytest.mark.asyncio
async def test_process_due_batch_retries_sse_failure_without_reprocessing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    batch = make_batch()
    cache = FakeWindowCache()
    publisher = FakePublisher()
    processor_calls = 0
    conversation = SimpleNamespace(
        id=batch.conversation_id,
        user_id=batch.user_id,
        character_id=batch.character_id,
        last_message_content="",
        last_message_at=None,
    )
    profile = SimpleNamespace(reply_strategy=make_reply_strategy_with_zero_chunk_delay())
    merge_history = SimpleNamespace(
        id=900,
        source_assistant_message_ids=[],
        assistant_content="",
        status=MergeHistoryStatus.PROCESSING,
    )
    assistant_messages: list[object] = []
    persisted = False

    class PersistingSession:
        def __init__(self) -> None:
            self.commit_count = 0

        async def commit(self) -> None:
            nonlocal persisted
            self.commit_count += 1
            persisted = True

    class PersistingSessionContext:
        session = PersistingSession()

        async def __aenter__(self) -> PersistingSession:
            return self.session

        async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
            return None

    class CountingProcessor:
        fail_if_called = False

        async def prepare_turn(self, item: PendingMessageBatch, *, db: object) -> object:
            _ = item, db
            nonlocal processor_calls
            if self.fail_if_called:
                raise AssertionError("processor should not be called on retry")
            processor_calls += 1
            return object()

        async def generate_turn(self, item: PendingMessageBatch, *, prompt_assembly: object) -> object:
            _ = prompt_assembly
            return SimpleNamespace(
                user_id=item.user_id,
                character_id=item.character_id,
                conversation_id=item.conversation_id,
                merged_user_content=item.merged_text,
                full_reply_text="reply",
                sanitized_reply_text="reply",
                emotion="happy",
                request_ids=item.request_ids,
                trace_id=item.trace_id,
                runtime_result=None,
            )

        async def save_prompt_report(self, item: PendingMessageBatch, *, processed: object, db: object) -> None:
            _ = item, processed, db

    class FailsFirstChunkPublisher(FakePublisher):
        def __init__(self) -> None:
            super().__init__()
            self.failed_once = False

        async def publish(self, user_id: int, *, event: str, data: dict[str, object]) -> None:
            if event == "reply_chunk" and not self.failed_once:
                self.failed_once = True
                raise RuntimeError("redis publish failed")
            await super().publish(user_id, event=event, data=data)

    async def fake_get_completed_merge_history_by_source_user_message_ids(**kwargs: object) -> object | None:
        assert kwargs["conversation_id"] == batch.conversation_id
        if "source_user_message_ids" in kwargs:
            assert kwargs["source_user_message_ids"] == [501]
        return merge_history if persisted else None

    async def fake_get_profile_by_character_id(**_: object) -> object:
        return profile

    async def fake_get_conversation_by_id(**kwargs: object) -> object:
        assert kwargs["conversation_id"] == batch.conversation_id
        return conversation

    async def fake_get_next_turn_index(**kwargs: object) -> int:
        assert kwargs["conversation_id"] == batch.conversation_id
        return 3

    async def fake_create_merge_history(**kwargs: object) -> object:
        assert kwargs["status"] == MergeHistoryStatus.PROCESSING
        assert kwargs["source_user_message_ids"] == [501]
        return merge_history

    async def fake_create_message(**kwargs: object) -> object:
        assert kwargs["sender_type"] == MessageSenderType.ASSISTANT
        message = SimpleNamespace(
            id=701 + len(assistant_messages),
            conversation_id=kwargs["conversation_id"],
            sender_type=kwargs["sender_type"],
            content=kwargs["content"],
            emotion=kwargs["emotion"],
            merge_history_id=kwargs["merge_history_id"],
            turn_sequence=kwargs["turn_sequence"],
            message_group_type=kwargs["message_group_type"],
            created_at=datetime.now(timezone.utc),
        )
        assistant_messages.append(message)
        return message

    async def fake_list_assistant_messages_by_merge_history_id(**kwargs: object) -> list[object]:
        assert kwargs["merge_history_id"] == merge_history.id
        return assistant_messages

    monkeypatch.setattr(
        window_worker_module,
        "get_completed_merge_history_by_source_user_message_ids",
        fake_get_completed_merge_history_by_source_user_message_ids,
    )
    monkeypatch.setattr(window_worker_module, "get_profile_by_character_id", fake_get_profile_by_character_id)
    monkeypatch.setattr(window_worker_module, "get_conversation_by_id", fake_get_conversation_by_id)
    monkeypatch.setattr(
        window_worker_module,
        "list_assistant_messages_by_merge_history_id",
        fake_list_assistant_messages_by_merge_history_id,
    )
    monkeypatch.setattr(
        message_sender_module,
        "get_completed_merge_history_by_idempotency_key",
        fake_get_completed_merge_history_by_source_user_message_ids,
    )
    monkeypatch.setattr(message_sender_module, "get_next_turn_index", fake_get_next_turn_index)
    monkeypatch.setattr(message_sender_module, "create_merge_history", fake_create_merge_history)
    monkeypatch.setattr(message_sender_module, "create_message", fake_create_message)
    monkeypatch.setattr(message_sender_module, "get_conversation_by_id", fake_get_conversation_by_id)

    flaky_publisher = FailsFirstChunkPublisher()
    processor = CountingProcessor()
    sender = MessageSender(flaky_publisher)  # type: ignore[arg-type]
    worker = make_message_window_worker(
        window_cache=cache,
        publisher=publisher,  # type: ignore[arg-type]
        processor=processor,  # type: ignore[arg-type]
        chunker=FakeChunker(),  # type: ignore[arg-type]
        sender=sender,
        history_compressor=FakeHistoryCompressor(),  # type: ignore[arg-type]
        session_factory=PersistingSessionContext,
    )

    await worker.process_due_batch(batch)

    assert PersistingSessionContext.session.commit_count == 1
    assert persisted is True
    assert merge_history.status == MergeHistoryStatus.COMPLETED
    assert len(assistant_messages) == 1
    assert processor_calls == 1
    assert len(cache.requeued) == 1
    assert cache.requeued[0][0] is batch
    assert batch.retry_count == 1

    processor.fail_if_called = True
    await worker.process_due_batch(cache.requeued[0][0])
    await worker.shutdown()

    assert processor_calls == 1
    assert len(cache.requeued) == 1
    assert PersistingSessionContext.session.commit_count == 1
    events = [event for _, event, _ in flaky_publisher.published]
    assert events == ["processing", "processing", "reply_chunk", "reply_done"]
    assert flaky_publisher.published[-2][2]["chunk_text"] == "reply"
    assert flaky_publisher.published[-1][2]["assistant_message_ids"] == [701]
    assert "assistant_message" not in flaky_publisher.published[-1][2]


@pytest.mark.asyncio
async def test_process_due_batch_requeues_without_publishing_terminal_error() -> None:
    batch = make_batch()
    cache = FakeWindowCache()
    publisher = FakePublisher()
    worker = make_message_window_worker(
        window_cache=cache,
        publisher=publisher,  # type: ignore[arg-type]
        session_factory=FailingSessionContext,
    )

    await worker.process_due_batch(batch)
    await worker.shutdown()

    assert len(cache.requeued) == 1
    requeued_batch, retry_seconds = cache.requeued[0]
    assert requeued_batch == batch
    assert requeued_batch.retry_count == 1
    assert retry_seconds >= 1
    assert publisher.published == []


@pytest.mark.asyncio
async def test_process_due_batch_does_not_retry_llm_terminal_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    batch = make_batch()
    cache = FakeWindowCache()
    publisher = FakePublisher()
    created_dead_letters: list[dict[str, object]] = []

    async def fake_get_completed_merge_history_by_source_user_message_ids(**_: object) -> object | None:
        return None

    async def fake_get_profile_by_character_id(**_: object) -> object:
        raise LLMTimeoutError("provider retries exhausted")

    async def fake_create_message_dead_letter(**kwargs: object) -> object:
        created_dead_letters.append(kwargs)
        return SimpleNamespace(id=1000)

    monkeypatch.setattr(
        window_worker_module,
        "get_completed_merge_history_by_source_user_message_ids",
        fake_get_completed_merge_history_by_source_user_message_ids,
    )
    monkeypatch.setattr(window_worker_module, "get_profile_by_character_id", fake_get_profile_by_character_id)
    monkeypatch.setattr(window_worker_module, "create_message_dead_letter", fake_create_message_dead_letter)

    CommitSessionContext.session = CommitSession()
    worker = make_message_window_worker(
        window_cache=cache,
        publisher=publisher,  # type: ignore[arg-type]
        session_factory=CommitSessionContext,
    )

    await worker.process_due_batch(batch)
    await worker.shutdown()

    assert cache.requeued == []
    assert batch.retry_count == 1
    assert CommitSessionContext.session.commit_count == 1
    assert len(created_dead_letters) == 1
    dead_letter = created_dead_letters[0]
    assert dead_letter["conversation_id"] == batch.conversation_id
    assert dead_letter["retry_count"] == 1
    assert dead_letter["error_message"] == "provider retries exhausted"
    assert len(publisher.published) == 1
    assert publisher.published[0][1] == "error"


@pytest.mark.asyncio
async def test_process_due_batch_records_dead_letter_after_third_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    batch = make_batch()
    batch.retry_count = 2
    cache = FakeWindowCache()
    publisher = FakePublisher()
    created_dead_letters: list[dict[str, object]] = []

    async def fake_get_completed_merge_history_by_source_user_message_ids(**_: object) -> object | None:
        return None

    async def fake_get_profile_by_character_id(**_: object) -> object:
        raise RuntimeError("processing failed")

    async def fake_create_message_dead_letter(**kwargs: object) -> object:
        created_dead_letters.append(kwargs)
        return SimpleNamespace(id=1000)

    monkeypatch.setattr(
        window_worker_module,
        "get_completed_merge_history_by_source_user_message_ids",
        fake_get_completed_merge_history_by_source_user_message_ids,
    )
    monkeypatch.setattr(window_worker_module, "get_profile_by_character_id", fake_get_profile_by_character_id)
    monkeypatch.setattr(window_worker_module, "create_message_dead_letter", fake_create_message_dead_letter)

    CommitSessionContext.session = CommitSession()
    worker = make_message_window_worker(
        window_cache=cache,
        publisher=publisher,  # type: ignore[arg-type]
        session_factory=CommitSessionContext,
    )

    await worker.process_due_batch(batch)
    await worker.shutdown()

    assert cache.requeued == []
    assert batch.retry_count == 3
    assert CommitSessionContext.session.commit_count == 1
    assert len(created_dead_letters) == 1
    dead_letter = created_dead_letters[0]
    assert dead_letter["user_id"] == batch.user_id
    assert dead_letter["character_id"] == batch.character_id
    assert dead_letter["conversation_id"] == batch.conversation_id
    assert dead_letter["request_ids"] == batch.request_ids
    assert dead_letter["source_user_message_ids"] == [501]
    assert dead_letter["merged_text"] == batch.merged_text
    assert dead_letter["trace_id"] == batch.trace_id
    assert dead_letter["retry_count"] == 3
    assert dead_letter["error_message"] == "processing failed"
    assert len(publisher.published) == 1
    assert publisher.published[0][1] == "error"


@pytest.mark.asyncio
async def test_explicit_sender_keeps_external_publisher_and_lifecycle() -> None:
    worker_publisher = FakePublisher()
    sender_publisher = FakePublisher()
    sender = MessageSender(sender_publisher)  # type: ignore[arg-type]
    worker = make_message_window_worker(
        window_cache=FakeWindowCache(),
        publisher=worker_publisher,  # type: ignore[arg-type]
        sender=sender,
    )

    assert worker._sender is sender
    assert sender.publisher is sender_publisher

    await worker.shutdown()

    assert worker_publisher.closed is True
    assert sender_publisher.closed is False


def test_constructor_rejects_mismatched_publisher_and_event_stream() -> None:
    publisher = FakePublisher()
    other_publisher = FakePublisher()
    event_stream = MessageEventStream(other_publisher)  # type: ignore[arg-type]

    with pytest.raises(ValueError, match="publisher must match event_stream.publisher"):
        make_message_window_worker(
            publisher=publisher,  # type: ignore[arg-type]
            event_stream=event_stream,
        )


@pytest.mark.asyncio
async def test_injected_initializer_and_event_stream_preserve_lifecycle_order() -> None:
    events: list[str] = []

    class OrderedCache(FakeWindowCache):
        async def startup(self) -> None:
            events.append("cache:start")
            await super().startup()

        async def shutdown(self) -> None:
            events.append("cache:shutdown")
            await super().shutdown()

    class OrderedPublisher(FakePublisher):
        async def shutdown(self) -> None:
            events.append("publisher:shutdown")
            await super().shutdown()

    class OrderedMemoryCaptureDispatcher(FakeMemoryCaptureDispatcher):
        async def shutdown(self) -> None:
            events.append("memory:shutdown")
            await super().shutdown()

    def initialize_models() -> None:
        events.append("models:initialize")

    cache = OrderedCache()
    publisher = OrderedPublisher()
    event_stream = MessageEventStream(publisher)  # type: ignore[arg-type]
    memory_capture_dispatcher = OrderedMemoryCaptureDispatcher()
    worker = make_message_window_worker(
        window_cache=cache,
        event_stream=event_stream,
        memory_capture_dispatcher=memory_capture_dispatcher,  # type: ignore[arg-type]
        model_initializer=initialize_models,
    )

    await worker.startup()
    await worker._event_stream.publish(1, event="probe", data={"ok": True})
    await worker.shutdown()

    assert publisher.published == [(1, "probe", {"ok": True})]
    assert events == [
        "models:initialize",
        "cache:start",
        "publisher:shutdown",
        "cache:shutdown",
        "memory:shutdown",
    ]


@pytest.mark.asyncio
async def test_process_due_batch_uses_injected_chunk_timing_resolver(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    batch = make_batch()
    reply_strategy = object()
    profile = SimpleNamespace(reply_strategy=reply_strategy)
    existing_merge_history = SimpleNamespace(id=900)
    existing_messages = [SimpleNamespace(id=701, content="cached reply")]
    timing = ChunkTimingConfig(
        seconds_per_char=0.5,
        min_delay_seconds=0.25,
        max_delay_seconds=2.0,
    )
    resolved: list[object | None] = []

    def resolve_timing(value: object | None) -> ChunkTimingConfig:
        resolved.append(value)
        return timing

    async def fake_get_profile_by_character_id(**_: object) -> object:
        return profile

    async def fake_get_completed_merge_history_by_source_user_message_ids(
        **_: object,
    ) -> object:
        return existing_merge_history

    async def fake_list_assistant_messages_by_merge_history_id(
        **_: object,
    ) -> list[object]:
        return existing_messages

    monkeypatch.setattr(
        window_worker_module,
        "get_profile_by_character_id",
        fake_get_profile_by_character_id,
    )
    monkeypatch.setattr(
        window_worker_module,
        "get_completed_merge_history_by_source_user_message_ids",
        fake_get_completed_merge_history_by_source_user_message_ids,
    )
    monkeypatch.setattr(
        window_worker_module,
        "list_assistant_messages_by_merge_history_id",
        fake_list_assistant_messages_by_merge_history_id,
    )

    sender = FakeSender()
    worker = make_message_window_worker(
        window_cache=FakeWindowCache(),
        publisher=FakePublisher(),  # type: ignore[arg-type]
        processor=FakeProcessor(),  # type: ignore[arg-type]
        chunker=FakeChunker(),  # type: ignore[arg-type]
        sender=sender,  # type: ignore[arg-type]
        history_compressor=FakeHistoryCompressor(),  # type: ignore[arg-type]
        memory_capture_dispatcher=FakeMemoryCaptureDispatcher(),  # type: ignore[arg-type]
        session_factory=WorkingSessionContext,
        chunk_timing_resolver=resolve_timing,
    )

    await worker.process_due_batch(batch)
    await worker.shutdown()

    assert resolved == [reply_strategy]
    assert sender.existing_calls[0]["timing"] is timing
