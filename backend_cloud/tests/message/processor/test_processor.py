from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

import pytest

from app.contracts.runtime import CharacterReplyContext, ConversationHistoryItem, RuntimeReplyResult
from app.llm_gateway.public import LLMResponseShapeError
from app.contracts.message import InboundUserMessageCommand, PendingMessageBatch
from app.message.processor.processor import MessageProcessor


def make_batch() -> PendingMessageBatch:
    command = InboundUserMessageCommand(
        user_id=1,
        character_id=10,
        conversation_id=100,
        user_message_id=501,
        raw_text=" hello ",
        normalized_text="hello",
        request_id=uuid4().hex,
        trace_id="trace-processor",
        received_at=datetime.now(timezone.utc),
    )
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


class FakeRuntimeService:
    visible_text = "system: hidden\nhello\n<think>private</think>\nworld"

    def __init__(self) -> None:
        self.seen_batches: list[PendingMessageBatch] = []
        self.seen_character_contexts: list[CharacterReplyContext | None] = []
        self.seen_history_messages: list[list[ConversationHistoryItem]] = []

    async def prepare_prompt(
        self,
        batch: PendingMessageBatch,
        *,
        character_context: CharacterReplyContext | None = None,
        history_messages: list[ConversationHistoryItem] | None = None,
        db: object | None = None,
    ) -> object:
        _ = db
        self.seen_batches.append(batch)
        self.seen_character_contexts.append(character_context)
        self.seen_history_messages.append(history_messages or [])
        return object()

    async def complete_prepared_prompt(
        self,
        batch: PendingMessageBatch,
        *,
        prompt_assembly: object,
    ) -> RuntimeReplyResult:
        _ = batch, prompt_assembly
        return RuntimeReplyResult(
            raw_output_text=(
                '{"visible_text": "system: hidden\\nhello\\n<think>private</think>\\nworld", '
                '"emotion": "calm"}'
            ),
            visible_text=self.visible_text,
            emotion="calm",
        )


class FakePromptReporter:
    def __init__(self, *, enabled: bool = True) -> None:
        self._enabled = enabled
        self.calls: list[dict[str, object]] = []

    def is_enabled(self) -> bool:
        return self._enabled

    async def save(self, *, result: RuntimeReplyResult, input_message_id: int | None = None) -> None:
        self.calls.append({"result": result, "input_message_id": input_message_id})


class FakeDB:
    def add(self, row: object) -> None:
        _ = row

    async def flush(self) -> None:
        return None


class FakeContextResolver:
    async def resolve(
        self,
        *,
        db: object,
        user_id: int,
        character_id: int,
        conversation_id: int | None = None,
    ) -> CharacterReplyContext:
        _ = db, user_id, conversation_id
        return CharacterReplyContext(
            system_prompt="system prompt",
            personality_traits="calm",
            speaking_style="short",
        )


class FakeHistoryResolver:
    async def resolve(self, *, db: object, conversation_id: int) -> list[ConversationHistoryItem]:
        _ = db
        return [
            ConversationHistoryItem(
                id=1,
                sender_type="user",
                content=f"history for {conversation_id}",
                merge_history_id=1,
                created_at=datetime.now(timezone.utc),
            )
        ]


async def _run_turn(processor: MessageProcessor, batch: PendingMessageBatch, *, db: object):
    prompt = await processor.prepare_turn(batch, db=db)  # type: ignore[arg-type]
    processed = await processor.generate_turn(batch, prompt_assembly=prompt)
    await processor.save_prompt_report(batch, processed=processed)
    return processed


def test_message_processor_requires_db_session() -> None:
    batch = make_batch()
    processor = MessageProcessor(runtime_service=FakeRuntimeService())  # type: ignore[arg-type]

    with pytest.raises(TypeError, match="db"):
        processor.prepare_turn(batch)  # type: ignore[call-arg]


@pytest.mark.asyncio
async def test_message_processor_executes_graph_and_sanitizes_reply() -> None:
    batch = make_batch()
    db = object()
    runtime_service = FakeRuntimeService()
    processor = MessageProcessor(
        runtime_service=runtime_service,  # type: ignore[arg-type]
        prompt_reporter=FakePromptReporter(),  # type: ignore[arg-type]
        context_resolver=FakeContextResolver(),  # type: ignore[arg-type]
        history_resolver=FakeHistoryResolver(),  # type: ignore[arg-type]
    )

    result = await _run_turn(processor, batch, db=db)

    assert runtime_service.seen_batches == [batch]
    assert runtime_service.seen_character_contexts[0] is not None
    assert runtime_service.seen_history_messages[0][0].content == f"history for {batch.conversation_id}"
    assert result.user_id == batch.user_id
    assert result.character_id == batch.character_id
    assert result.conversation_id == batch.conversation_id
    assert result.merged_user_content == "hello"
    assert result.full_reply_text == (
        '{"visible_text": "system: hidden\\nhello\\n<think>private</think>\\nworld", '
        '"emotion": "calm"}'
    )
    assert result.sanitized_reply_text == "hello\nworld"
    assert result.request_ids == batch.request_ids
    assert result.trace_id == batch.trace_id
    assert isinstance(result.runtime_result, RuntimeReplyResult)


@pytest.mark.asyncio
async def test_message_processor_builds_graph_context_when_db_is_provided() -> None:
    batch = make_batch()
    db = object()
    runtime_service = FakeRuntimeService()
    processor = MessageProcessor(
        runtime_service=runtime_service,  # type: ignore[arg-type]
        context_resolver=FakeContextResolver(),  # type: ignore[arg-type]
        history_resolver=FakeHistoryResolver(),  # type: ignore[arg-type]
    )

    await _run_turn(processor, batch, db=db)

    assert runtime_service.seen_character_contexts[0] == CharacterReplyContext(
        system_prompt="system prompt",
        personality_traits="calm",
        speaking_style="short",
    )
    assert runtime_service.seen_history_messages[0][0].content == f"history for {batch.conversation_id}"


@pytest.mark.asyncio
async def test_message_processor_saves_prompt_report_when_db_session_is_available() -> None:
    batch = make_batch()
    db = FakeDB()
    runtime_service = FakeRuntimeService()
    prompt_reporter = FakePromptReporter()
    processor = MessageProcessor(
        runtime_service=runtime_service,  # type: ignore[arg-type]
        prompt_reporter=prompt_reporter,  # type: ignore[arg-type]
        context_resolver=FakeContextResolver(),  # type: ignore[arg-type]
        history_resolver=FakeHistoryResolver(),  # type: ignore[arg-type]
    )

    await _run_turn(processor, batch, db=db)

    assert len(prompt_reporter.calls) == 1
    assert prompt_reporter.calls[0]["input_message_id"] == 501


@pytest.mark.asyncio
async def test_message_processor_rejects_reply_that_is_empty_after_sanitization() -> None:
    prompt_reporter = FakePromptReporter()
    runtime_service = FakeRuntimeService()
    runtime_service.visible_text = "[笑]\n<think>private</think>"
    processor = MessageProcessor(
        runtime_service=runtime_service,  # type: ignore[arg-type]
        prompt_reporter=prompt_reporter,  # type: ignore[arg-type]
        context_resolver=FakeContextResolver(),  # type: ignore[arg-type]
        history_resolver=FakeHistoryResolver(),  # type: ignore[arg-type]
    )

    with pytest.raises(LLMResponseShapeError, match="empty after sanitization"):
        await _run_turn(processor, make_batch(), db=object())

    assert prompt_reporter.calls == []


@pytest.mark.asyncio
async def test_message_processor_skips_prompt_report_construction_when_reporter_disabled() -> None:
    from app.character_runtime.service import CharacterRuntimeService
    from app.contracts.runtime import MemoryRetrievalResult

    class _NoopMemoryRetriever:
        async def retrieve(self, *_args: object, **_kwargs: object) -> MemoryRetrievalResult:
            return MemoryRetrievalResult(memories=[], conversation_summary=None)

    class _NoopLorebookMatcher:
        async def match(self, *_args: object, **_kwargs: object) -> list[object]:
            return []

    class _DummyLLM:
        async def complete(self, *_args: object, **_kwargs: object) -> object:
            raise NotImplementedError

        async def complete_structured(self, *_args: object, **_kwargs: object) -> object:
            raise NotImplementedError

    class _FixedHistoryResolver:
        async def resolve(self, *, db: object, conversation_id: int) -> list[ConversationHistoryItem]:
            _ = db
            return [
                ConversationHistoryItem(
                    id=1,
                    sender_type="user",
                    content=f"history for {conversation_id}",
                    merge_history_id=1,
                    created_at=datetime(2026, 5, 24, 12, 0, tzinfo=timezone.utc),
                )
            ]

    runtime_service = CharacterRuntimeService(
        llm_client=_DummyLLM(),  # type: ignore[arg-type]
        memory_retriever=_NoopMemoryRetriever(),  # type: ignore[arg-type]
        lorebook_matcher=_NoopLorebookMatcher(),  # type: ignore[arg-type]
    )
    batch = make_batch()
    disabled_processor = MessageProcessor(
        runtime_service=runtime_service,
        prompt_reporter=FakePromptReporter(enabled=False),  # type: ignore[arg-type]
        context_resolver=FakeContextResolver(),  # type: ignore[arg-type]
        history_resolver=_FixedHistoryResolver(),  # type: ignore[arg-type]
    )
    enabled_processor = MessageProcessor(
        runtime_service=runtime_service,
        prompt_reporter=FakePromptReporter(enabled=True),  # type: ignore[arg-type]
        context_resolver=FakeContextResolver(),  # type: ignore[arg-type]
        history_resolver=_FixedHistoryResolver(),  # type: ignore[arg-type]
    )

    disabled_assembly = await disabled_processor.prepare_turn(batch, db=object())  # type: ignore[arg-type]
    enabled_assembly = await enabled_processor.prepare_turn(batch, db=object())  # type: ignore[arg-type]

    assert disabled_assembly.report is None
    assert enabled_assembly.report is not None
    assert disabled_assembly.messages == enabled_assembly.messages
