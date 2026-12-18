"""Live2D 主动生成批次的运行时上下文纯函数。"""

from __future__ import annotations

from app.contracts.live2d import (
    Live2DProactiveInteractionType,
    Live2DProactiveSource,
    Live2DProactiveTriggerType,
)
from app.contracts.message import ProactiveRuntimeContext


def build_proactive_runtime_context(
    *,
    source: Live2DProactiveSource,
    trigger_type: Live2DProactiveTriggerType,
    observation_id: str | None,
    interaction_type: Live2DProactiveInteractionType,
    requested_topic: str | None,
) -> ProactiveRuntimeContext:
    """把主动链路信息整理为 ContextPlanner 可消费的运行时上下文。"""
    return ProactiveRuntimeContext(
        source=source,
        trigger_type=trigger_type,
        display_target="live2d",
        companion_mode=True,
        interaction_type=interaction_type,
        observation_id=observation_id,
        suggested_topic=normalize_proactive_topic(requested_topic),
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
) -> Live2DProactiveInteractionType:
    if trigger_type == "manual":
        return "manual_topic"
    return "periodic_checkin"


def normalize_proactive_topic(topic: str | None) -> str | None:
    """把手动话题规范化为参考数据，避免提升为 system 指令。"""
    normalized = topic.strip() if isinstance(topic, str) else ""
    return normalized[:240] or None
