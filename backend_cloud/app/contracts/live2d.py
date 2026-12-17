"""Live2D 接口模型与业务实现共同依赖的基础类型。"""

from __future__ import annotations

from typing import Annotated, Final, Literal, TypeAlias

from pydantic import StringConstraints


Live2DProactiveTriggerType: TypeAlias = Literal["screen", "schedule", "manual"]
Live2DProactiveSource: TypeAlias = Literal[
    "proactive_screen_observation",
    "system_nudge",
]
Live2DProactiveInteractionType: TypeAlias = Literal[
    "periodic_checkin",
    "screen_comment",
    "manual_topic",
]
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
LIVE2D_MODEL_ID_PATTERN: Final[str] = r"^[a-z][a-z0-9_-]{0,63}$"
Live2DModelId: TypeAlias = Annotated[
    str,
    StringConstraints(pattern=LIVE2D_MODEL_ID_PATTERN, min_length=1, max_length=64),
]
DEFAULT_LIVE2D_MODEL_ID: Final[str] = "default"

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
    "LIVE2D_MODEL_ID_PATTERN",
    "Live2DModelId",
    "Live2DProactiveFrequencyMode",
    "Live2DProactiveInteractionType",
    "Live2DProactiveQueueStatus",
    "Live2DProactiveSource",
    "Live2DProactiveTriggerType",
    "PRESET_LIVE2D_PROACTIVE_FREQUENCY",
    "ProactiveFeedbackSignal",
    "default_live2d_proactive_frequency_for_persist",
    "default_live2d_proactive_quiet_hours_for_persist",
    "default_live2d_proactive_screen_observation_for_persist",
]
