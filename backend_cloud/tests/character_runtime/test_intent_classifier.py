from __future__ import annotations

import pytest

from app.character_runtime.intent_classifier import IntentClassifier
from app.contracts.runtime import CharacterRuntimeState
from app.contracts.message import ProactiveRuntimeContext


def make_state(text: str) -> CharacterRuntimeState:
    return CharacterRuntimeState(
        user_id=1,
        character_id=10,
        conversation_id=100,
        current_user_message=text,
        current_message_time=None,
        trace_id="trace",
    )


@pytest.mark.parametrize(
    "text",
    ["帮我记一下，我喜欢黑咖啡", "明天早上提醒我交周报", "你还记得我喜欢什么吗？", "今天好累"],
)
def test_intent_classifier_uses_one_retrieval_policy_for_regular_chat(text: str) -> None:
    intent = IntentClassifier().classify(make_state(text))

    assert intent.needs_memory is True
    assert intent.needs_lorebook is True


def test_intent_classifier_detects_farewell_without_memory() -> None:
    intent = IntentClassifier().classify(make_state("晚安"))

    assert intent.needs_memory is False
    assert intent.needs_lorebook is False


def test_intent_classifier_routes_proactive_turn_without_parsing_task_text() -> None:
    state = make_state("提醒我检查代码")
    state.turn_kind = "proactive"

    intent = IntentClassifier().classify(state)

    assert intent.needs_memory is False
    assert intent.needs_lorebook is True


def test_intent_classifier_allows_manual_proactive_topic_to_use_memory_and_lorebook() -> None:
    state = make_state("")
    state.turn_kind = "proactive"
    state.retrieval_query = "用户喜欢的咖啡"
    state.proactive_context = ProactiveRuntimeContext(
        source="system_nudge",
        trigger_type="manual",
        display_target="live2d",
        companion_mode=True,
        interaction_type="manual_topic",
        suggested_topic="用户喜欢的咖啡",
    )

    intent = IntentClassifier().classify(state)

    assert intent.needs_memory is True
    assert intent.needs_lorebook is True


def test_intent_classifier_enables_memory_recall_for_screen_comment_with_query() -> None:
    state = make_state("")
    state.turn_kind = "proactive"
    state.retrieval_query = "VS Code TypeScript TS2345 排查"
    state.proactive_context = ProactiveRuntimeContext(
        source="proactive_screen_observation",
        trigger_type="screen",
        display_target="live2d",
        companion_mode=True,
        interaction_type="screen_comment",
        screen_summary="正在 VS Code 中调试 TS2345",
    )

    intent = IntentClassifier().classify(state)

    assert intent.needs_memory is True
    assert intent.needs_lorebook is True
