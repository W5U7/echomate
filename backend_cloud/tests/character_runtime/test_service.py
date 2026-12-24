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


@pytest.mark.asyncio
async def test_character_runtime_differentiates_prompt_by_model_id_across_chat_and_screen_observe() -> None:
    from app.character_runtime.service import ScreenProactiveRuntimeInput
    from app.contracts.runtime import CharacterReplyContext
    from app.llm_output.schemas import ScreenProactiveReply

    # 1. Chat / proactive text runtime prompt differentiation
    chat_system_prompts: dict[str, str] = {}
    for model_id in ("pixel-cat", "pixel-dog", "pixel-slime"):
        llm = FakeStructuredLLMClient(structured_response=make_structured_response("你好"))
        service = CharacterRuntimeService(llm_client=llm)
        await _run_reply(
            service,
            make_batch(),
            character_context=CharacterReplyContext(
                system_prompt="你是伙伴",
                personality_traits="友善",
                speaking_style="短句",
                model_id=model_id,
            ),
        )
        chat_system_prompts[model_id] = llm.structured_calls[0]["messages"][0].content

    assert len(set(chat_system_prompts.values())) == 3
    assert "三花小猫" in chat_system_prompts["pixel-cat"]
    assert "元气豆柴" in chat_system_prompts["pixel-dog"]
    assert "史莱姆" in chat_system_prompts["pixel-slime"]

    # 2. Screen observation VLM system prompt differentiation + frame-to-frame byte stability
    screen_system_prompts: dict[str, str] = {}
    for model_id in ("pixel-cat", "pixel-dog", "pixel-slime"):
        reply = ScreenProactiveReply(
            action="silent",
            change_level="unchanged",
            activity="coding",
            confidence=80,
            scene_summary="写代码",
        )
        vlm = FakeStructuredLLMClient(
            structured_response=StructuredLLMResponse(
                parsed=reply,
                raw_content=reply.model_dump_json(),
            )
        )
        service = CharacterRuntimeService(llm_client=vlm)
        for idx, app_name in enumerate(("Code.exe", "Chrome.exe")):
            await service.observe_screen(
                ScreenProactiveRuntimeInput(
                    user_id=1,
                    character_id=10,
                    conversation_id=100,
                    trace_id=f"trace-{model_id}-{idx}",
                    observation_id=f"obs-{model_id}-{idx}",
                    current_image_data_url="data:image/webp;base64,AAAA",
                    app_name=app_name,
                    character_name="星见",
                    model_id=model_id,
                )
            )
        # Same species across different dynamic frames must keep byte-identical system prompt for KV-cache
        assert vlm.structured_calls[0]["messages"][0].content == vlm.structured_calls[1]["messages"][0].content
        screen_system_prompts[model_id] = vlm.structured_calls[0]["messages"][0].content

    assert len(set(screen_system_prompts.values())) == 3
    assert "像素小猫" in screen_system_prompts["pixel-cat"]
    assert "像素小狗" in screen_system_prompts["pixel-dog"]
    assert "像素史莱姆" in screen_system_prompts["pixel-slime"]

    # 3. Invalid runtime_input.model_id falls back to normalized character_context.model_id
    fallback_reply = ScreenProactiveReply(
        action="silent",
        change_level="unchanged",
        activity="coding",
        confidence=80,
        scene_summary="写代码",
    )
    fallback_vlm = FakeStructuredLLMClient(
        structured_response=StructuredLLMResponse(
            parsed=fallback_reply,
            raw_content=fallback_reply.model_dump_json(),
        )
    )
    fallback_service = CharacterRuntimeService(llm_client=fallback_vlm)
    await fallback_service.observe_screen(
        ScreenProactiveRuntimeInput(
            user_id=1,
            character_id=10,
            conversation_id=100,
            trace_id="trace-fallback-species",
            observation_id="obs-fallback-species",
            current_image_data_url="data:image/webp;base64,AAAA",
            character_name="星见",
            character_context=CharacterReplyContext(
                system_prompt="你是伙伴",
                personality_traits="友善",
                speaking_style="短句",
                model_id="pixel-cat",
            ),
            model_id="invalid-unknown-pet",  # type: ignore[arg-type]
        )
    )
    assert "像素小猫" in fallback_vlm.structured_calls[0]["messages"][0].content


@pytest.mark.asyncio
async def test_periodic_proactive_recalls_memory_and_lorebook_for_species_and_screen_observe_injects_lorebook_and_watch_downgrade() -> None:
    from app.character_runtime.service import ScreenProactiveRuntimeInput
    from app.contracts.runtime import CharacterReplyContext
    from app.llm_output.schemas import ScreenProactiveReply

    # 1. Periodic check-in for pixel-cat populates species recall keywords -> triggers BOTH memory & lorebook!
    llm = FakeStructuredLLMClient(structured_response=make_structured_response("哼，别熬太晚。"))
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
    await _run_reply(
        service,
        batch,
        character_context=CharacterReplyContext(
            system_prompt="三花伴读猫",
            personality_traits="高冷",
            speaking_style="简短",
            model_id="pixel-cat",
        ),
        db=object(),
    )
    assert len(retriever.calls) == 1
    assert len(lorebook_matcher.calls) == 1
    assert "小鱼干" in retriever.calls[0]["state"].retrieval_query  # type: ignore[attr-defined]

    # 2. Screen observe injects triggered_lorebook_lines & companion_bond_hint AND downgrades bubble during force_react_only_watch
    bubble_reply = ScreenProactiveReply(
        action="bubble_comment",
        change_level="major",
        activity="coding",
        confidence=90,
        scene_summary="深夜调试",
        bubble_text="太晚了还不睡？",
        compact_text="太晚了快睡",
        emotion="calm",
        micro_action="peek",
    )
    vlm = FakeStructuredLLMClient(
        structured_response=StructuredLLMResponse(
            parsed=bubble_reply,
            raw_content=bubble_reply.model_dump_json(),
        )
    )
    screen_service = CharacterRuntimeService(llm_client=vlm)
    obs_result = await screen_service.observe_screen(
        ScreenProactiveRuntimeInput(
            user_id=1,
            character_id=10,
            conversation_id=100,
            trace_id="trace-lore-watch",
            observation_id="obs-lore-watch",
            current_image_data_url="data:image/webp;base64,AAAA",
            app_name="Code.exe",
            character_name="阿橘",
            model_id="pixel-cat",
            triggered_lorebook_lines=("[三花猫的傲娇习惯] 听到铃铛会竖耳，熬夜时嘴硬陪夜。",),
            companion_bond_hint="当前正处于被连戳后的傲娇冷战期。",
            force_react_only_watch=True,
        )
    )
    user_parts = vlm.structured_calls[0]["messages"][1].content
    instruction_text = user_parts[-1].text
    assert "三花猫的傲娇习惯" in instruction_text
    assert "傲娇冷战期" in instruction_text
    assert "夜间静默陪夜窗口" in instruction_text
    # Even if VLM proposed bubble_comment, force_react_only_watch MUST downgrade it to react_only with null text
    assert obs_result.reply.action == "react_only"
    assert obs_result.reply.skip_reason == "late_night_react_only_watch"
    assert obs_result.reply.bubble_text is None
    assert obs_result.reply.compact_text is None
