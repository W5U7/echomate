"""Live2D 接口模型与业务实现共同依赖的基础类型。"""

from __future__ import annotations

from typing import Final, Literal, TypeAlias, cast


Live2DProactiveTriggerType: TypeAlias = Literal["schedule", "manual"]
Live2DProactiveSource: TypeAlias = Literal["system_nudge"]
Live2DProactiveQueueStatus: TypeAlias = Literal["queued", "skipped"]
ProactiveFeedbackSignal: TypeAlias = Literal[
    "bubble_reply",
    "bubble_positive",
    "manual_observe",
    "bubble_ignored",
    "bubble_dismiss",
    "observation_paused",
    "app_blocked",
    "pet_hidden_after_bubble",
]
Live2DProactiveFrequencyMode: TypeAlias = Literal[
    "silent",
    "low",
    "medium",
    "high",
    "custom",
]
LIVE2D_MODEL_IDS: Final[tuple[str, ...]] = (
    "default",
    "pixel-cat",
    "pixel-dog",
    "pixel-slime",
)
Live2DModelId: TypeAlias = Literal[
    "default",
    "pixel-cat",
    "pixel-dog",
    "pixel-slime",
]
DEFAULT_LIVE2D_MODEL_ID: Final[Live2DModelId] = "default"


def normalize_live2d_model_id(value: object) -> Live2DModelId:
    """规范化 Live2D 桌宠模型 ID，缺失或非法值安全回退到默认标识。"""
    if isinstance(value, str):
        cleaned = value.strip()
        if cleaned in LIVE2D_MODEL_IDS:
            return cast(Live2DModelId, cleaned)
    return DEFAULT_LIVE2D_MODEL_ID

DEFAULT_FREQUENCY_MODE: Final[Live2DProactiveFrequencyMode] = "medium"
DEFAULT_CUSTOM_INTERVAL_MINUTES: Final[int] = 30
DEFAULT_CUSTOM_PROBABILITY: Final[int] = 80
PRESET_LIVE2D_PROACTIVE_FREQUENCY: Final[
    dict[Live2DProactiveFrequencyMode, tuple[int, int]]
] = {
    "silent": (30, 0),
    "low": (60, 80),
    "medium": (30, 80),
    "high": (10, 80),
    "custom": (DEFAULT_CUSTOM_INTERVAL_MINUTES, DEFAULT_CUSTOM_PROBABILITY),
}


def default_live2d_proactive_frequency_for_persist() -> dict[str, object]:
    """返回稳定的默认频率持久化形状。"""
    interval_minutes, probability = PRESET_LIVE2D_PROACTIVE_FREQUENCY[DEFAULT_FREQUENCY_MODE]
    return {
        "mode": DEFAULT_FREQUENCY_MODE,
        "interval_minutes": interval_minutes,
        "probability": probability,
    }


DEFAULT_QUIET_HOURS_ENABLED: Final[bool] = False
DEFAULT_QUIET_HOURS_START_HOUR: Final[int] = 23
DEFAULT_QUIET_HOURS_END_HOUR: Final[int] = 8
DEFAULT_QUIET_HOURS_TIMEZONE_OFFSET_MINUTES: Final[int] = 480


def default_live2d_proactive_screen_observation_for_persist() -> dict[str, object]:
    return {"enabled": False}


def default_live2d_proactive_quiet_hours_for_persist() -> dict[str, object]:
    return {
        "enabled": DEFAULT_QUIET_HOURS_ENABLED,
        "start_hour": DEFAULT_QUIET_HOURS_START_HOUR,
        "end_hour": DEFAULT_QUIET_HOURS_END_HOUR,
        "timezone_offset_minutes": DEFAULT_QUIET_HOURS_TIMEZONE_OFFSET_MINUTES,
    }


__all__ = [
    "DEFAULT_CUSTOM_INTERVAL_MINUTES",
    "DEFAULT_CUSTOM_PROBABILITY",
    "DEFAULT_FREQUENCY_MODE",
    "DEFAULT_LIVE2D_MODEL_ID",
    "DEFAULT_QUIET_HOURS_ENABLED",
    "DEFAULT_QUIET_HOURS_END_HOUR",
    "DEFAULT_QUIET_HOURS_START_HOUR",
    "DEFAULT_QUIET_HOURS_TIMEZONE_OFFSET_MINUTES",
    "LIVE2D_MODEL_IDS",
    "Live2DModelId",
    "Live2DProactiveFrequencyMode",
    "Live2DProactiveQueueStatus",
    "Live2DProactiveSource",
    "Live2DProactiveTriggerType",
    "PRESET_LIVE2D_PROACTIVE_FREQUENCY",
    "ProactiveFeedbackSignal",
    "default_live2d_proactive_frequency_for_persist",
    "default_live2d_proactive_quiet_hours_for_persist",
    "default_live2d_proactive_screen_observation_for_persist",
    "normalize_live2d_model_id",
]
