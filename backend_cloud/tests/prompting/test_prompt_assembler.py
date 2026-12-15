from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Literal
from uuid import uuid4

from app.character_runtime.context_planner import ContextPlanner
from app.character_runtime.state_resolver import RuntimeStateResolver
from app.contracts.runtime import (
    CharacterReplyContext,
    ConversationHistoryItem,
    RetrievedConversationSummary,
    RetrievedMemory,
    RuntimeIntent,
)
from app.contracts.message import (
    InboundUserMessageCommand,
    PendingMessageBatch,
    ProactiveRuntimeContext,
)
from app.prompting.assembler import PromptAssembler
from app.llm_gateway.contracts import LLMMessage
from app.user_persona.public import resolve_user_astro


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
        trace_id="trace-assembler",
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


def make_context() -> CharacterReplyContext:
    return CharacterReplyContext(
        system_prompt="Your name is Star.",
        personality_traits="calm and direct",
        speaking_style="short sentences",
    )


def make_history_item(
    *,
    item_id: int,
    sender_type: Literal["user", "assistant"],
    content: str,
) -> ConversationHistoryItem:
    return ConversationHistoryItem(
        id=item_id,
        sender_type=sender_type,
        content=content,
        message_group_type="assistant_full" if sender_type == "assistant" else "merged_user",
        merge_history_id=item_id,
        created_at=datetime(2026, 5, 24, 11, 59, tzinfo=timezone.utc),
    )


def test_prompt_assembler_builds_messages_and_report() -> None:
    batch = make_batch()
    history_messages = [
        make_history_item(item_id=1, sender_type="user", content="previous user message"),
        make_history_item(item_id=2, sender_type="assistant", content="previous assistant reply"),
    ]
    state = RuntimeStateResolver().resolve(
        batch=batch,
        character_context=make_context(),
        history_messages=history_messages,
    )
    state.retrieved_memories = [
        RetrievedMemory(
            memory_type="user_profile_fact",
            memory_id=7,
            content="user likes black coffee",
            score=0.9,
            salience=90,
            source=object(),
        )
    ]
    state.conversation_summary = RetrievedConversationSummary(
        summary_id=9,
        summary_text="The user said they were refactoring yesterday.",
        token_estimate=10,
        source=object(),
    )
    context_plan = ContextPlanner().plan(state=state, intent=RuntimeIntent())
    result = PromptAssembler().assemble(
        context_plan=context_plan,
        model_name="test-model",
    )

    assert len(result.messages) == 5
    assert all(isinstance(message, LLMMessage) for message in result.messages)
    assert [message.role for message in result.messages] == [
        "system",
        "user",
        "assistant",
        "system",
        "user",
    ]
    assert "【core_safety】" not in result.messages[0].content
    assert "【output_contract】" not in result.messages[0].content
    assert "【role_boundary】" not in result.messages[0].content
    assert "【安全规则】" in result.messages[0].content
    assert "【输出协议】" in result.messages[0].content
    assert "【角色边界协议】" in result.messages[0].content
    assert "Your name is Star." in result.messages[0].content
    assert "user likes black coffee" in result.messages[0].content
    assert "CONTACT_USER -> SELF_BOT" in result.messages[1].content
    assert "SELF_BOT -> CONTACT_USER" in result.messages[2].content
    assert "仅供上下文参考" in result.messages[1].content
    assert "仅供上下文参考" in result.messages[2].content
    assert "CONTACT_USER -> SELF_BOT" in result.messages[-1].content
    assert "hello" in result.messages[-1].content
    assert result.messages[-1].content.endswith("visible_text 不要包含消息头。")
    assert result.report.trace_id == "trace-assembler"
    assert result.report.model_name == "test-model"
    assert result.report.recent_history_count == 2
    assert result.report.total_input_tokens > 0
    assert [item["role"] for item in result.report.prompt_messages] == [
        "system",
        "user",
        "assistant",
        "system",
        "user",
    ]
    assert [item["type"] for item in result.report.prompt_messages] == [
        "SystemMessage",
        "HumanMessage",
        "AIMessage",
        "SystemMessage",
        "HumanMessage",
    ]
    assert result.report.prompt_messages[0]["content"] == result.messages[0].content
    assert result.report.prompt_messages[-1]["content"] == result.messages[-1].content
    assert [block.name for block in result.report.included_blocks] == [
        "core_safety",
        "output_contract",
        "role_boundary",
        "character_identity",
        "speaking_style",
        "relevant_user_facts",
        "conversation_summary",
        "recent_dialogue",
        "post_history_instruction",
        "current_user_message",
    ]


def test_prompt_assembler_keeps_recent_dialogue_without_token_budget() -> None:
    batch = make_batch()
    state = RuntimeStateResolver().resolve(
        batch=batch,
        history_messages=[
            make_history_item(item_id=1, sender_type="user", content="a long old message"),
            make_history_item(item_id=2, sender_type="assistant", content="new"),
        ],
    )
    context_plan = ContextPlanner().plan(state=state, intent=RuntimeIntent())
    result = PromptAssembler().assemble(
        context_plan=context_plan,
    )

    assert result.report.recent_history_count == 2
    assert "CONTACT_USER -> SELF_BOT" in result.messages[-4].content
    assert "SELF_BOT -> CONTACT_USER" in result.messages[-3].content
    assert "仅供上下文参考" in result.messages[-4].content
    assert result.messages[-3].content.endswith("new")


def test_prompt_assembler_includes_proactive_context_block() -> None:
    batch = make_batch()
    batch.proactive_context = ProactiveRuntimeContext(
        source="proactive_screen_observation",
        trigger_type="screen",
        display_target="live2d",
        companion_mode=True,
        observation_id="obs-1",
        screen_summary="The user is reading a TypeScript error.",
        screen_activity="coding",
        screen_confidence=82,
        suggested_topic="The TypeScript error.",
        constraints=("Keep the reply short.",),
    )
    batch.turn_kind = "proactive"
    state = RuntimeStateResolver().resolve(batch=batch)
    context_plan = ContextPlanner().plan(state=state, intent=RuntimeIntent())

    result = PromptAssembler().assemble(context_plan=context_plan)

    system_content = result.messages[0].content
    assert "proactive_context" not in system_content
    assert "Live2D" in system_content
    assert "TypeScript error" in system_content
    assert "obs-1" not in system_content
    assert "82" not in system_content
    assert "live2d-preflight-7" not in system_content
    assert "The TypeScript error." in system_content
    assert "proactive_context" in [block.name for block in result.report.included_blocks]
    assert "proactive_task" in [block.name for block in result.report.included_blocks]
    assert "current_user_message" not in [block.name for block in result.report.included_blocks]
    assert [item["role"] for item in result.report.prompt_messages] == ["system", "system"]
    assert "[当前消息][CONTACT_USER -> SELF_BOT]" not in "\n".join(str(item.content) for item in result.messages)
    assert "不是 CONTACT_USER 的消息" in result.messages[-1].content


def test_prompt_assembler_includes_user_known_profile_block() -> None:
    batch = make_batch()
    context = make_context()
    context.user_astro = resolve_user_astro(date(1998, 7, 12))
    state = RuntimeStateResolver().resolve(batch=batch, character_context=context)
    context_plan = ContextPlanner().plan(state=state, intent=RuntimeIntent())
    result = PromptAssembler().assemble(context_plan=context_plan)

    assert "user_known_profile" in [block.name for block in result.report.included_blocks]
    assert "太阳星座：巨蟹座" in result.messages[0].content
    assert "四象：水象" in result.messages[0].content
    assert "1998-07-12" not in result.messages[0].content
    assert [block.name for block in result.report.included_blocks][:6] == [
        "core_safety",
        "output_contract",
        "role_boundary",
        "character_identity",
        "speaking_style",
        "user_known_profile",
    ]
