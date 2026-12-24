"""Live2D 主动消息模块的稳定 DTO 契约。"""

from __future__ import annotations

from dataclasses import dataclass

from app.contracts.live2d import (
    DEFAULT_LIVE2D_MODEL_ID,
    Live2DModelId,
    Live2DProactiveFrequencyMode as _Live2DProactiveFrequencyMode,
)


@dataclass(frozen=True, slots=True)
class Live2DProactiveDecision:
    """纯领域决策结果。"""

    should_enqueue: bool
    reason: str = "allowed"
    retry_after_seconds: int | None = None


@dataclass(frozen=True, slots=True)
class Live2DProactiveFrequencyConfig:
    """自动主动消息的用户频率、安静时段与屏幕观察开关配置。"""

    mode: _Live2DProactiveFrequencyMode
    interval_minutes: int
    probability: int
    quiet_hours_enabled: bool = False
    quiet_hours_start_hour: int = 23
    quiet_hours_end_hour: int = 8
    quiet_hours_timezone_offset_minutes: int = 480
    screen_observation_enabled: bool = False
    model_id: Live2DModelId = DEFAULT_LIVE2D_MODEL_ID

    @property
    def interval_seconds(self) -> int:
        return self.interval_minutes * 60

    @property
    def enabled(self) -> bool:
        return self.mode != "silent" and self.probability > 0


__all__ = [
    "Live2DProactiveDecision",
    "Live2DProactiveFrequencyConfig",
]
