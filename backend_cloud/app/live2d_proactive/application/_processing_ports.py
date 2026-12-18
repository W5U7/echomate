"""Live2D 主动消息后台生成用例的结构化依赖端口。"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from contextlib import AbstractAsyncContextManager
from typing import Protocol, TypeAlias

from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.message import (
    ChunkTimingConfig,
    PendingMessageBatch,
    ProcessedReplyResult,
    ReplyChunkPlan,
)
from app.models.chat import Conversation, Message


AsyncSessionFactory: TypeAlias = Callable[[], AbstractAsyncContextManager[AsyncSession]]


class ProactiveReplyGuardDecisionView(Protocol):
    """生成用例读取的重复内容拦截结果。"""

    @property
    def suppressed(self) -> bool: ...

    @property
    def similarity(self) -> float: ...

    @property
    def matched_merge_history_id(self) -> int | None: ...

    @property
    def reason(self) -> str | None: ...


class MessageProcessorPort(Protocol):
    """把主动消息批次转换为清洗后回复的三段式短事务处理端口。"""

    async def prepare_turn(
        self,
        batch: PendingMessageBatch,
        *,
        db: AsyncSession,
    ) -> object: ...

    async def generate_turn(
        self,
        batch: PendingMessageBatch,
        *,
        prompt_assembly: object,
    ) -> ProcessedReplyResult: ...

    async def save_prompt_report(
        self,
        batch: PendingMessageBatch,
        *,
        processed: ProcessedReplyResult,
        db: AsyncSession,
    ) -> None: ...


class ReplyChunkerPort(Protocol):
    """把完整回复转换为分片发送计划的端口。"""

    def build_plan(
        self,
        processed: ProcessedReplyResult,
        *,
        timing: ChunkTimingConfig,
    ) -> ReplyChunkPlan: ...


class MessageSenderPort(Protocol):
    """持久化回复计划并发布成功 SSE 的短事务发送端口。"""

    async def persist_reply_plan(
        self,
        *,
        db: AsyncSession,
        conversation: Conversation,
        plan: ReplyChunkPlan,
        source_user_message_ids: list[int],
        idempotency_key: str | None = None,
    ) -> tuple[int, list[Message]]: ...

    async def publish_reply_events(
        self,
        *,
        plan: ReplyChunkPlan,
        merge_history_id: int,
        assistant_messages: list[Message],
        extra_event_fields: dict[str, object] | None = None,
    ) -> None: ...

    async def send_existing_reply(
        self,
        *,
        user_id: int,
        character_id: int,
        conversation_id: int,
        request_ids: list[str],
        trace_id: str | None,
        merge_history_id: int,
        assistant_messages: list[Message],
        timing: ChunkTimingConfig | None = None,
        source: str = "user_message",
        display_target: str = "chat",
        trigger_type: str = "manual",
        observation_id: str | None = None,
        companion_mode: bool = False,
    ) -> tuple[int, list[Message]]: ...


class SSEEventPublisherPort(Protocol):
    """向用户事件流发布一条 SSE 记录的端口。"""

    async def publish(
        self,
        user_id: int,
        *,
        event: str,
        data: dict[str, object],
    ) -> None: ...


class ReplyGuardEvaluator(Protocol):
    """同步评估主动回复是否与近期内容重复的 callable。"""

    def __call__(
        self,
        *,
        candidate_text: str,
        recent_replies: Iterable[tuple[int, str]],
    ) -> ProactiveReplyGuardDecisionView: ...


ChunkTimingResolver: TypeAlias = Callable[[object | None], ChunkTimingConfig]
