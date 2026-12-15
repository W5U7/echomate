"""Live2D 主动消息应用用例返回的数据结构。"""

from __future__ import annotations

from dataclasses import dataclass

from app.contracts.live2d import (
    Live2DProactivePreflightStatus,
    Live2DProactiveQueueStatus,
)


@dataclass(slots=True)
class ProactiveMessageAttemptResult:
    """主动消息候选执行结果；只暴露调用方实际需要的调度信息。"""

    status: Live2DProactiveQueueStatus
    skip_reason: str | None = None
    retry_after_seconds: int | None = None
    next_check_after_seconds: int | None = None
    task_id: str | None = None


@dataclass(slots=True)
class ProactiveMessagePreflightResult:
    """截图前预检结果，返回给前端决定是否继续截图链路。"""

    candidate_id: str
    status: Live2DProactivePreflightStatus
    decision_ticket: str | None = None
    skip_reason: str | None = None
    retry_after_seconds: int | None = None
    next_check_after_seconds: int | None = None
