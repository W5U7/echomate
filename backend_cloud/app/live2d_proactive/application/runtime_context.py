"""Live2D 主动生成批次的运行时上下文纯函数。"""

from __future__ import annotations

from app.contracts.live2d import (
    Live2DProactiveInteractionType,
    Live2DProactiveSource,
    Live2DProactiveTriggerType,
)
from app.live2d_proactive.domain.policies import SCREEN_OBSERVATION_SOURCES
from app.contracts.message import ProactiveRuntimeContext
from app.models.screen_observation_debug import ScreenObservationDebugRecord


def build_proactive_runtime_context(
    *,
    source: Live2DProactiveSource,
    trigger_type: Live2DProactiveTriggerType,
    observation_id: str | None,
    interaction_type: Live2DProactiveInteractionType,
    requested_topic: str | None,
    screen_observation: ScreenObservationDebugRecord | None,
    screen_prior_similar_streak: int = 0,
) -> ProactiveRuntimeContext:
    """把主动链路信息整理为 ContextPlanner 可消费的运行时上下文。"""
    return ProactiveRuntimeContext(
        source=source,
        trigger_type=trigger_type,
        display_target="live2d",
        companion_mode=True,
        interaction_type=interaction_type,
        observation_id=observation_id,
        screen_summary=(
            screen_observation.summary if screen_observation is not None else None
        ),
        screen_activity=(
            screen_observation.activity if screen_observation is not None else None
        ),
        screen_confidence=(
            screen_observation.confidence if screen_observation is not None else None
        ),
        screen_change_level=(
            screen_observation.change_level if screen_observation is not None else None
        ),
        screen_change_summary=(
            screen_observation.change_summary if screen_observation is not None else None
        ),
        screen_reference_observation_id=(
            screen_observation.reference_observation_id
            if screen_observation is not None
            else None
        ),
        screen_similar_streak=(
            screen_observation.similar_streak if screen_observation is not None else 0
        ),
        screen_prior_similar_streak=max(0, screen_prior_similar_streak),
        suggested_topic=(
            screen_observation.suggested_topic
            if screen_observation is not None
            else normalize_proactive_topic(requested_topic)
        ),
        constraints=(
            "自然、轻量、不打扰。",
            "回复控制在 1 到 2 句。",
            "不要提到系统、后台任务或 prompt。",
        ),
    )


def build_live2d_proactive_instruction(
    *,
    interaction_type: Live2DProactiveInteractionType,
) -> str:
    """按互动类型生成服务端可信任务，不接受客户端 prompt。"""
    instructions = {
        "periodic_checkin": "请以当前角色身份发起一次自然、简短的桌宠陪伴互动。",
        "screen_comment": "请只依据提供的屏幕观察事实，做一句自然、克制的轻量评论。",
        "manual_topic": "请围绕提供的可选话题，以当前角色身份发起一次简短互动。",
    }
    return instructions[interaction_type]


def resolve_interaction_type(
    *,
    trigger_type: Live2DProactiveTriggerType,
    source: Live2DProactiveSource,
) -> Live2DProactiveInteractionType:
    if trigger_type == "manual":
        return "manual_topic"
    if trigger_type == "screen" or is_screen_observation_source(source):
        return "screen_comment"
    return "periodic_checkin"


def normalize_proactive_topic(topic: str | None) -> str | None:
    """把手动话题规范化为参考数据，避免提升为 system 指令。"""
    normalized = topic.strip() if isinstance(topic, str) else ""
    return normalized[:240] or None


def is_screen_observation_source(source: Live2DProactiveSource) -> bool:
    """判断本次主动消息是否来自屏幕观察链路。"""
    return source in SCREEN_OBSERVATION_SOURCES
