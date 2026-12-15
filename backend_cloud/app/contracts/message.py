"""消息处理链共享的稳定类型、DTO 与窗口端口契约。

本模块只依赖 Python 标准库，供消息模块内部以及 Conversation、Character Runtime、
Live2D 主动消息等外部消费者共享。Redis、SQLAlchemy、ORM 实体和具体 Service 均不得
进入这里。
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime
from typing import Literal, TypeAlias


MessageBatchSource: TypeAlias = Literal[
    "user_message",
    "proactive_idle",
    "screen_observation",
    "proactive_screen_observation",
    "system_nudge",
]
MessageDisplayTarget: TypeAlias = Literal["chat", "live2d"]
MessageTriggerType: TypeAlias = Literal["idle", "screen", "schedule", "manual"]
MessageTurnKind: TypeAlias = Literal["user", "proactive"]
ProactiveMessageSource: TypeAlias = Literal[
    "proactive_idle",
    "screen_observation",
    "proactive_screen_observation",
    "system_nudge",
]
ProactiveDisplayTarget: TypeAlias = Literal["live2d"]
ProactiveInteractionType: TypeAlias = Literal[
    "periodic_checkin",
    "screen_comment",
    "manual_topic",
]
ReplyEmotion: TypeAlias = Literal["calm", "sad", "angry", "happy", "disappointed"]


@dataclass(slots=True)
class InboundUserMessageCommand:
    """经过输入规范化、可写入合并窗口的用户消息命令。"""

    user_id: int
    character_id: int
    conversation_id: int | None
    user_message_id: int | None
    raw_text: str
    normalized_text: str
    request_id: str
    trace_id: str | None
    received_at: datetime


@dataclass(slots=True)
class ProactiveRuntimeContext:
    """主动消息传给角色运行时的专用上下文。

    这里的内容不会作为普通聊天历史出现，只会被 ContextPlanner 格式化进 prompt，
    用来告诉模型这是桌宠主动互动，以及可选的截图观察结果。
    """

    source: ProactiveMessageSource
    trigger_type: MessageTriggerType
    display_target: ProactiveDisplayTarget
    companion_mode: bool
    interaction_type: ProactiveInteractionType = "periodic_checkin"
    observation_id: str | None = None
    screen_summary: str | None = None
    screen_activity: str | None = None
    screen_confidence: int | None = None
    screen_change_level: Literal["initial", "unchanged", "minor", "major"] | None = None
    screen_change_summary: str | None = None
    screen_reference_observation_id: str | None = None
    screen_similar_streak: int = 0
    screen_prior_similar_streak: int = 0
    suggested_topic: str | None = None
    constraints: tuple[str, ...] = ()


@dataclass(slots=True)
class PendingMessageBatch:
    """消息 worker 的统一处理批次。

    普通聊天 batch 来自 Redis 合并窗口；Live2D 主动消息 batch 由主动消息应用用例
    直接构造，带 source/display_target/proactive_context，确保只投递到桌宠窗口。
    """

    user_id: int
    character_id: int
    conversation_id: int
    request_ids: list[str]
    messages: list[InboundUserMessageCommand]
    merged_text: str
    window_started_at: datetime
    window_closed_at: datetime
    trace_id: str | None
    retry_count: int = 0
    source: MessageBatchSource = "user_message"
    display_target: MessageDisplayTarget = "chat"
    trigger_type: MessageTriggerType = "manual"
    observation_id: str | None = None
    companion_mode: bool = False
    proactive_context: ProactiveRuntimeContext | None = None
    turn_kind: MessageTurnKind = "user"

    def first_request_id(self) -> str:
        """返回本批消息的首个请求 ID，作为事件关联主键。"""
        if not self.request_ids:
            raise ValueError("PendingMessageBatch.request_ids must not be empty")
        return self.request_ids[0]


@dataclass(slots=True)
class WindowEnqueueResult:
    """一条消息写入合并窗口后的稳定结果。"""

    queued_count: int
    window_seconds: int


class MessageWindowCache(ABC):
    """消息合并窗口的抽象端口。"""

    @abstractmethod
    async def enqueue(
        self,
        command: InboundUserMessageCommand,
        *,
        window_seconds: int,
    ) -> WindowEnqueueResult:
        raise NotImplementedError

    @abstractmethod
    async def pop_due_batches(self, *, limit: int = 20) -> list[PendingMessageBatch]:
        raise NotImplementedError

    @abstractmethod
    async def requeue_batch(
        self,
        batch: PendingMessageBatch,
        *,
        window_seconds: int,
    ) -> None:
        raise NotImplementedError

    async def startup(self) -> None:
        return None

    async def shutdown(self) -> None:
        return None


@dataclass(slots=True)
class ChunkTimingConfig:
    """控制每个回复分片发送延迟的可变配置快照。"""

    seconds_per_char: float
    min_delay_seconds: float
    max_delay_seconds: float


@dataclass(slots=True)
class ProcessedReplyResult:
    """消息处理器完成生成和清洗后的稳定结果。"""

    user_id: int
    character_id: int
    conversation_id: int
    merged_user_content: str
    full_reply_text: str
    sanitized_reply_text: str
    emotion: ReplyEmotion
    request_ids: list[str]
    trace_id: str | None
    runtime_result: object | None = None
    source: str = "user_message"
    display_target: str = "chat"
    trigger_type: str = "manual"
    observation_id: str | None = None
    companion_mode: bool = False
    turn_kind: MessageTurnKind = "user"


@dataclass(slots=True)
class ReplyChunkPlan:
    """回复经过分片和节奏计算后的稳定发送计划。"""

    user_id: int
    character_id: int
    conversation_id: int
    merged_user_content: str
    full_reply_text: str
    sanitized_reply_text: str
    emotion: ReplyEmotion
    chunk_list: list[str]
    chunk_count: int
    chunk_strategy: str
    timing: ChunkTimingConfig
    request_ids: list[str]
    trace_id: str | None
    source: str = "user_message"
    display_target: str = "chat"
    trigger_type: str = "manual"
    observation_id: str | None = None
    companion_mode: bool = False
    turn_kind: MessageTurnKind = "user"


__all__ = [
    "ChunkTimingConfig",
    "InboundUserMessageCommand",
    "MessageBatchSource",
    "MessageDisplayTarget",
    "MessageTriggerType",
    "MessageTurnKind",
    "MessageWindowCache",
    "PendingMessageBatch",
    "ProactiveDisplayTarget",
    "ProactiveInteractionType",
    "ProactiveMessageSource",
    "ProactiveRuntimeContext",
    "ProcessedReplyResult",
    "ReplyChunkPlan",
    "ReplyEmotion",
    "WindowEnqueueResult",
]
