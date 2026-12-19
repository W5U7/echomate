from __future__ import annotations

from datetime import datetime, timezone
from uuid import uuid4

import pytest

from app.character_runtime.service import CharacterRuntimeService
from app.contracts.runtime import ConversationHistoryItem
from app.core.errors import ValidationError
from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
)
from app.llm_gateway.contracts import (
    LLMUsage,
    StructuredLLMResponse,
)
from app.llm_gateway.errors import LLMEmptyResponseError
from app.llm_output.schemas import ReplyEmotion, StructuredReply


class FakeStructuredLLMClient:
    def __init__(self, *, structured_response: object | BaseException) -> None:
        self.structured_response = structured_response
        self.structured_calls: list[dict[str, object]] = []

    async def complete_structured(self, messages, **kwargs):  # type: ignore[no-untyped-def]
        self.structured_calls.append({"messages": messages, "kwargs": kwargs})
        if isinstance(self.structured_response, BaseException):
            raise self.structured_response
        return self.structured_response


class FakePlainLLMClient:
    pass


def make_structured_response(
    visible_text: str,
    *,
    emotion: ReplyEmotion = "calm",
    raw_content: str | None = None,
    reasoning_content: str | None = None,
    model: str | None = None,
    response_id: str | None = None,
    finish_reason: str | None = None,
    usage: LLMUsage | None = None,
    metadata: dict[str, object] | None = None,
) -> StructuredLLMResponse[StructuredReply]:
    return StructuredLLMResponse(
        parsed=StructuredReply(visible_text=visible_text, emotion=emotion),
        raw_content=(
            raw_content
            or f'{{"visible_text": "{visible_text}", "emotion": "{emotion}"}}'
        ),
        reasoning_content=reasoning_content,
        model=model,
        response_id=response_id,
        finish_reason=finish_reason,
        usage=usage,
        metadata=metadata or {},
    )


class FakeMemoryRetriever:
    def __init__(self) -> None:
        self.calls: list[dict[str, object]] = []

    async def retrieve(self, db, *, state, intent):  # type: ignore[no-untyped-def]
        self.calls.append({"db": db, "state": state, "intent": intent})
        from app.contracts.runtime import MemoryRetrievalResult, RetrievedMemory

        return MemoryRetrievalResult(
            memories=[
                RetrievedMemory(
                    memory_type="user_profile_fact",
                    memory_id=8,
                    content="user likes black coffee",
                    score=0.9,
                    salience=90,
                    source=object(),
                )
            ]
        )


class FakeLorebookMatcher:
    def __init__(self) -> None:
        self.calls: list[dict[str, object]] = []

    async def match(self, db, *, state):  # type: ignore[no-untyped-def]
        self.calls.append({"db": db, "state": state})
        from app.contracts.runtime import TriggeredLorebookEntry

        return [
            TriggeredLorebookEntry(
                entry_id=12,
                title="Icy's job",
                content="Icy is a mobile nail artist in Taipei.",
                priority=90,
                token_budget=80,
                trigger_type="keyword",
                matched_keys=["nail"],
            )
        ]


def make_batch() -> PendingMessageBatch:
    received_at = datetime(2026, 5, 24, 12, 0, tzinfo=timezone.utc)
    command = InboundUserMessageCommand(
        user_id=1,
        character_id=10,
        conversation_id=100,
        user_message_id=501,
        raw_text="hello",
        normalized_text="hello",
        request_id=uuid4().hex,
        trace_id="trace-runtime",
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


def make_history_item() -> ConversationHistoryItem:
    return ConversationHistoryItem(
        id=1,
        sender_type="assistant",
        content="previous reply",
        message_group_type="assistant_full",
        merge_history_id=1,
        created_at=datetime(2026, 5, 24, 11, 59, tzinfo=timezone.utc),
    )


async def _run_reply(
    service: CharacterRuntimeService,
    batch: PendingMessageBatch,
    *,
    character_context: CharacterReplyContext | None = None,
    history_messages: list[ConversationHistoryItem] | None = None,
    db: object | None = None,
):
    prompt = await service.prepare_prompt(
        batch,
        character_context=character_context,
        history_messages=history_messages,
        db=db,  # type: ignore[arg-type]
    )
    return await service.complete_prepared_prompt(batch, prompt_assembly=prompt)


@pytest.mark.asyncio
async def test_character_runtime_invokes_one_model_call_and_parses_reply() -> None:
    llm = FakeStructuredLLMClient(
        structured_response=make_structured_response("hello there")
    )
    service = CharacterRuntimeService(llm_client=llm)

    result = await _run_reply(
        service,
        make_batch(),
        character_context=None,
        history_messages=[make_history_item()],
    )

    assert len(llm.structured_calls) == 1
    assert result.visible_text == "hello there"
    assert result.prompt_report is not None
    assert result.prompt_report.trace_id == "trace-runtime"
    assert result.prompt_report.recent_history_count == 1
    messages = llm.structured_calls[0]["messages"]
    assert "【输出协议】" in messages[0].content
    assert "hello" in messages[-1].content
    assert messages[-1].content.endswith("visible_text 不要包含消息头。")


@pytest.mark.asyncio
async def test_character_runtime_prefers_structured_output() -> None:
    llm = FakeStructuredLLMClient(
        structured_response=make_structured_response("hello there")
    )
    service = CharacterRuntimeService(llm_client=llm)

    result = await _run_reply(service, make_batch())

    assert result.visible_text == "hello there"
    assert result.parsed_json == {
        "visible_text": "hello there",
        "emotion": "calm",
    }
    assert len(llm.structured_calls) == 1
    assert llm.structured_calls[0]["kwargs"]["schema"].__name__ == "StructuredReply"
    context = llm.structured_calls[0]["kwargs"]["context"]
    assert context.purpose == "character_runtime"


@pytest.mark.asyncio
async def test_character_runtime_preserves_raw_metadata_from_structured_output() -> None:
    usage = LLMUsage(input_tokens=9, output_tokens=6, total_tokens=15)
    llm = FakeStructuredLLMClient(
        structured_response=make_structured_response(
            "hello there",
            reasoning_content="think first",
            model="test-model",
            response_id="response-1",
            finish_reason="stop",
            usage=usage,
            metadata={
                "response_type": "AIMessage",
                "response_metadata": {"model_name": "test-model"},
                "additional_kwargs": {"reasoning_content": "think first"},
                "usage_metadata": {
                    "input_tokens": 9,
                    "output_tokens": 6,
                    "total_tokens": 15,
                },
            },
        )
    )
    service = CharacterRuntimeService(llm_client=llm)

    result = await _run_reply(service, make_batch())

    assert result.visible_text == "hello there"
    assert result.raw_output_text == '{"visible_text": "hello there", "emotion": "calm"}'
    assert result.response_type == "AIMessage"
    assert result.response_metadata == {
        "model_name": "test-model",
        "response_id": "response-1",
        "finish_reason": "stop",
        "usage_metadata": {"input_tokens": 9, "output_tokens": 6, "total_tokens": 15},
    }
    assert result.additional_kwargs == {"reasoning_content": "think first"}
    assert result.prompt_report is not None
    assert result.prompt_report.model_name == "test-model"


@pytest.mark.asyncio
async def test_character_runtime_rejects_empty_structured_output() -> None:
    llm = FakeStructuredLLMClient(
        structured_response=LLMEmptyResponseError("LLM provider returned an empty response"),
    )
    service = CharacterRuntimeService(llm_client=llm)

    with pytest.raises(LLMEmptyResponseError) as exc_info:
        await _run_reply(service, make_batch())

    assert exc_info.value.code == "LLM_EMPTY_RESPONSE"
    assert len(llm.structured_calls) == 1


@pytest.mark.asyncio
async def test_character_runtime_rejects_plain_text_reply() -> None:
    llm = FakeStructuredLLMClient(
        structured_response=StructuredLLMResponse(
            parsed="plain text reply",  # type: ignore[type-var]
            raw_content="plain text reply",
        )
    )
    service = CharacterRuntimeService(llm_client=llm)

    with pytest.raises(ValidationError) as exc_info:
        await _run_reply(service, make_batch())

    assert exc_info.value.code == "STRUCTURED_LLM_PAYLOAD_INVALID"


def test_character_runtime_requires_structured_llm_client() -> None:
    with pytest.raises(ValidationError) as exc_info:
        CharacterRuntimeService(llm_client=FakePlainLLMClient())  # type: ignore[arg-type]

    assert exc_info.value.code == "STRUCTURED_LLM_CLIENT_REQUIRED"


def test_character_runtime_requires_composition_root_injection() -> None:
    with pytest.raises(TypeError, match="llm_client"):
        CharacterRuntimeService()  # type: ignore[call-arg]


@pytest.mark.asyncio
async def test_character_runtime_keeps_usage_metadata_and_reasoning_content() -> None:
    llm = FakeStructuredLLMClient(
        structured_response=make_structured_response(
            "hello there",
            reasoning_content="think first",
            model="test-model",
            usage=LLMUsage(input_tokens=11, output_tokens=7, total_tokens=18),
            metadata={
                "response_type": "AIMessage",
                "response_metadata": {"model_name": "test-model"},
                "additional_kwargs": {"reasoning_content": "think first"},
                "usage_metadata": {
                    "input_tokens": 11,
                    "output_tokens": 7,
                    "total_tokens": 18,
                },
            },
        )
    )
    service = CharacterRuntimeService(llm_client=llm)

    result = await _run_reply(service, make_batch())

    assert result.response_metadata == {
        "model_name": "test-model",
        "usage_metadata": {"input_tokens": 11, "output_tokens": 7, "total_tokens": 18},
    }
    assert result.additional_kwargs == {"reasoning_content": "think first"}
    assert result.prompt_report is not None
    assert result.prompt_report.model_name == "test-model"


@pytest.mark.asyncio
async def test_character_runtime_retrieves_memory_when_db_is_provided() -> None:
    llm = FakeStructuredLLMClient(
        structured_response=make_structured_response(
            "I remember that you like black coffee."
        )
    )
    retriever = FakeMemoryRetriever()
    lorebook_matcher = FakeLorebookMatcher()
    service = CharacterRuntimeService(
        llm_client=llm,
        memory_retriever=retriever,  # type: ignore[arg-type]
        lorebook_matcher=lorebook_matcher,  # type: ignore[arg-type]
    )
    db = object()

    result = await _run_reply(service, make_batch(), db=db)

    assert len(retriever.calls) == 1
    assert retriever.calls[0]["db"] is db
    assert len(lorebook_matcher.calls) == 1
    assert lorebook_matcher.calls[0]["db"] is db
    assert result.prompt_report is not None
    assert [(item.memory_type, item.memory_id) for item in result.prompt_report.included_memory_refs] == [
        ("user_profile_fact", 8)
    ]
    assert "user likes black coffee" not in llm.structured_calls[0]["messages"][0].content
    assert "Icy is a mobile nail artist" not in llm.structured_calls[0]["messages"][0].content
    post_history_system = llm.structured_calls[0]["messages"][-2].content
    assert "user likes black coffee" in post_history_system
    assert "Icy is a mobile nail artist" in post_history_system


@pytest.mark.asyncio
async def test_character_runtime_matches_lorebook_without_retrieving_memory_for_periodic_proactive_turn() -> None:
    llm = FakeStructuredLLMClient(
        structured_response=make_structured_response("I am here with you.")
    )
    retriever = FakeMemoryRetriever()
    lorebook_matcher = FakeLorebookMatcher()
    service = CharacterRuntimeService(
        llm_client=llm,
        memory_retriever=retriever,  # type: ignore[arg-type]
        lorebook_matcher=lorebook_matcher,  # type: ignore[arg-type]
    )
    batch = make_batch()
    batch.turn_kind = "proactive"
    batch.merged_text = "请以当前角色身份发起一次自然、简短的桌宠陪伴互动。"
    batch.proactive_context = ProactiveRuntimeContext(
        source="system_nudge",
        trigger_type="schedule",
        display_target="live2d",
        companion_mode=True,
        interaction_type="periodic_checkin",
    )
    db = object()

    result = await _run_reply(service, batch, db=db)

    assert retriever.calls == []
    assert len(lorebook_matcher.calls) == 1
    assert lorebook_matcher.calls[0]["db"] is db
    assert result.prompt_report is not None
    assert result.prompt_report.included_memory_refs == []
    assert "Icy is a mobile nail artist" not in llm.structured_calls[0]["messages"][0].content
    assert "Icy is a mobile nail artist" in llm.structured_calls[0]["messages"][-1].content
