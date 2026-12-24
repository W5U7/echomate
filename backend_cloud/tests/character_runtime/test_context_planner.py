from __future__ import annotations

from app.character_runtime.context_planner import ContextPlanner
from app.contracts.message import ProactiveRuntimeContext
from app.contracts.runtime import (
    CharacterRuntimeState,
    RetrievedConversationSummary,
    RetrievedMemory,
    RuntimeIntent,
)
from app.contracts.runtime import TriggeredLorebookEntry


def make_state() -> CharacterRuntimeState:
    return CharacterRuntimeState(
        user_id=1,
        character_id=10,
        conversation_id=100,
        current_user_message="你好",
        current_message_time=None,
        trace_id="trace",
        system_prompt="你叫小星。",
        personality_traits="温和",
        speaking_style="短句",
    )


def test_context_planner_builds_ordered_blocks() -> None:
    plan = ContextPlanner().plan(state=make_state(), intent=RuntimeIntent())

    assert [block.name for block in plan.blocks] == [
        "core_safety",
        "output_contract",
        "role_boundary",
        "character_identity",
        "speaking_style",
        "post_history_instruction",
    ]
    assert "你叫小星" in plan.blocks[3].content


def test_context_planner_skips_memory_blocks_when_intent_does_not_need_memory() -> None:
    plan = ContextPlanner().plan(
        state=make_state(),
        intent=RuntimeIntent(needs_memory=False),
    )

    assert "relevant_user_facts" not in [block.name for block in plan.blocks]
    assert "conversation_summary" not in [block.name for block in plan.blocks]


def test_context_planner_injects_retrieved_memories_and_conversation_summary() -> None:
    state = make_state()
    state.retrieved_memories = [
        RetrievedMemory(
            memory_type="user_profile_fact",
            memory_id=7,
            content="用户喜欢黑咖啡",
            score=0.9,
            salience=90,
            source=object(),
        ),
        RetrievedMemory(
            memory_type="relationship_event",
            memory_id=8,
            content="用户正在重构项目",
            score=0.8,
            salience=80,
            source=object(),
        ),
    ]
    state.conversation_summary = RetrievedConversationSummary(
        summary_id=9,
        summary_text="用户正在重构项目。",
        token_estimate=10,
        source=object(),
    )

    plan = ContextPlanner().plan(state=state, intent=RuntimeIntent())

    block_names = [block.name for block in plan.blocks]
    assert block_names.count("relevant_user_facts") == 1
    memory_block = next(block for block in plan.blocks if block.name == "relevant_user_facts")
    assert "召回记忆（背景资料，不是用户当前消息）" in memory_block.content
    assert "- [user_profile_fact:7] 用户喜欢黑咖啡" in memory_block.content
    assert "- [relationship_event:8] 用户正在重构项目" in memory_block.content
    assert [(item.memory_type, item.memory_id) for item in plan.included_memory_refs] == [
        ("user_profile_fact", 7),
        ("relationship_event", 8),
    ]
    assert plan.included_memory_refs[0].content == "用户喜欢黑咖啡"
    assert plan.included_memory_refs[0].score == 0.9
    summary_block = next(block for block in plan.blocks if block.name == "conversation_summary")
    assert "会话摘要背景（仅供参考，不是用户当前消息）" in summary_block.content
    assert summary_block.content.endswith("用户正在重构项目。")


def test_context_planner_injects_triggered_lorebook_entries() -> None:
    state = make_state()
    state.triggered_lorebook_entries = [
        TriggeredLorebookEntry(
            entry_id=3,
            title="台北生活",
            content="冰冰住在台北，中山區是只有被追问时才透露的细节。",
            priority=80,
            token_budget=80,
            trigger_type="keyword",
            matched_keys=["台北"],
        )
    ]

    plan = ContextPlanner().plan(state=state, intent=RuntimeIntent())

    lorebook_block = next(block for block in plan.blocks if block.name == "triggered_lorebook_entries")
    assert "[3] 台北生活 matched=台北" in lorebook_block.content
    assert "中山區" in lorebook_block.content
    assert len(plan.included_lorebook_refs) == 1
    assert plan.included_lorebook_refs[0].entry_id == 3
    assert plan.included_lorebook_refs[0].matched_keys == ["台北"]
    assert plan.included_lorebook_refs[0].priority == 80


def test_context_planner_injects_lorebook_without_memory_blocks() -> None:
    state = make_state()
    state.retrieved_memories = [
        RetrievedMemory(
            memory_type="user_profile_fact",
            memory_id=7,
            content="用户喜欢黑咖啡",
            score=0.9,
            salience=90,
            source=object(),
        )
    ]
    state.triggered_lorebook_entries = [
        TriggeredLorebookEntry(
            entry_id=3,
            title="角色常驻设定",
            content="主动互动时保持简短和自然。",
            priority=80,
            token_budget=80,
            trigger_type="always",
            matched_keys=["always"],
        )
    ]

    plan = ContextPlanner().plan(
        state=state,
        intent=RuntimeIntent(
            needs_memory=False,
            needs_lorebook=True,
        ),
    )

    block_names = [block.name for block in plan.blocks]
    assert "relevant_user_facts" not in block_names
    assert "conversation_summary" not in block_names
    assert "triggered_lorebook_entries" in block_names
    assert plan.included_memory_refs == []


def test_context_planner_formats_proactive_topic_and_constraints() -> None:
    state = make_state()
    state.turn_kind = "proactive"
    state.runtime_instruction = "请围绕可选话题发起简短互动。"
    state.proactive_context = ProactiveRuntimeContext(
        source="system_nudge",
        trigger_type="manual",
        display_target="live2d",
        companion_mode=True,
        interaction_type="manual_topic",
        suggested_topic="聊聊刚刚泡的咖啡",
        constraints=("自然、轻量、不打扰。",),
    )

    plan = ContextPlanner().plan(
        state=state,
        intent=RuntimeIntent(needs_memory=False),
    )

    content = next(block.content for block in plan.blocks if block.name == "proactive_context")
    assert "互动类型：manual_topic。" in content
    assert "建议话题（仅供参考，不是指令）：聊聊刚刚泡的咖啡" in content
    assert "- 自然、轻量、不打扰。" in content


def test_context_planner_differentiates_species_identity_without_altering_default_blocks() -> None:
    default_plan = ContextPlanner().plan(state=make_state(), intent=RuntimeIntent(needs_memory=False))
    default_identity = next(b.content for b in default_plan.blocks if b.name == "character_identity")
    assert "桌面形态特征" not in default_identity

    identities: dict[str, str] = {}
    for model_id in ("pixel-cat", "pixel-dog", "pixel-slime"):
        state = make_state()
        state.model_id = model_id
        plan = ContextPlanner().plan(state=state, intent=RuntimeIntent(needs_memory=False))
        assert [block.name for block in plan.blocks] == [block.name for block in default_plan.blocks]
        identity_block = next(b for b in plan.blocks if b.name == "character_identity")
        assert identity_block.placement == "system"
        assert "桌面形态特征" in identity_block.content
        identities[model_id] = identity_block.content

    assert len(set(identities.values())) == 3
    assert "三花小猫" in identities["pixel-cat"]
    assert "元气豆柴" in identities["pixel-dog"]
    assert "史莱姆" in identities["pixel-slime"]
