"""Live2D 主动消息模块的稳定 DTO 与端口契约。

本模块只保留 dataclass 和 Protocol；策略常量、默认值构造以及运行时框架、
ORM 实体和具体 Repository 均不得进入这里。
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from app.contracts.live2d import (
    Live2DProactiveFrequencyMode as _Live2DProactiveFrequencyMode,
    Live2DProactiveSource as _Live2DProactiveSource,
    Live2DProactiveTriggerType as _Live2DProactiveTriggerType,
)


@dataclass(frozen=True, slots=True)
class Live2DProactiveDecision:
    """纯领域决策结果。"""

    should_enqueue: bool
    reason: str = "allowed"
    retry_after_seconds: int | None = None


@dataclass(frozen=True, slots=True)
class Live2DProactiveFrequencyConfig:
    """自动主动消息的用户频率与安静时段配置。"""

    mode: _Live2DProactiveFrequencyMode
    interval_minutes: int
    probability: int
    quiet_hours_enabled: bool = False
    quiet_hours_start_hour: int = 23
    quiet_hours_end_hour: int = 8
    quiet_hours_timezone_offset_minutes: int = 480

    @property
    def interval_seconds(self) -> int:
        return self.interval_minutes * 60

    @property
    def enabled(self) -> bool:
        return self.mode != "silent" and self.probability > 0

    def as_metadata(self) -> dict[str, object]:
        return {
            "mode": self.mode,
            "interval_minutes": self.interval_minutes,
            "probability": self.probability,
            "quiet_hours": {
                "enabled": self.quiet_hours_enabled,
                "start_hour": self.quiet_hours_start_hour,
                "end_hour": self.quiet_hours_end_hour,
                "timezone_offset_minutes": self.quiet_hours_timezone_offset_minutes,
            },
        }


class FrequencyConfigView(Protocol):
    @property
    def enabled(self) -> bool: ...

    @property
    def interval_seconds(self) -> int: ...


class DecisionView(Protocol):
    @property
    def should_enqueue(self) -> bool: ...

    @property
    def reason(self) -> str: ...

    @property
    def retry_after_seconds(self) -> int | None: ...

class ScreenObservationDecisionView(Protocol):
    character_id: int
    status: str
    summary: str | None
    activity: str | None
    confidence: int | None
    should_comment: bool | None


class FrequencyResolver(Protocol):
    def __call__(
        self,
        reply_strategy: object | None,
    ) -> Live2DProactiveFrequencyConfig: ...


class DecisionResolver(Protocol):
    def __call__(
        self,
        *,
        trigger_type: _Live2DProactiveTriggerType,
        source: _Live2DProactiveSource,
        observation_id: str | None,
        screen_observation: ScreenObservationDecisionView | None,
        expected_character_id: int | None = None,
        frequency_config: Live2DProactiveFrequencyConfig | None = None,
        last_frequency_attempt_at: datetime | None = None,
        now: datetime | None = None,
    ) -> DecisionView: ...


class TraceIdNormalizer(Protocol):
    def __call__(self, value: object) -> str: ...


__all__ = [
    "DecisionResolver",
    "DecisionView",
    "FrequencyConfigView",
    "FrequencyResolver",
    "Live2DProactiveDecision",
    "Live2DProactiveFrequencyConfig",
    "ScreenObservationDecisionView",
    "TraceIdNormalizer",
]
