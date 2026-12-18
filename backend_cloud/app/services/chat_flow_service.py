from __future__ import annotations

from collections.abc import Callable
from typing import Any, Protocol, TypeAlias

from sqlalchemy.ext.asyncio import AsyncSession

from app.conversation import public as conversation_history
from app.conversation.public import (
    ClearConversationMessagesResult,
    ConversationMessagesResult,
    QueueMessageResult,
)
from app.core.trace_ids import normalize_trace_id
from app.crud.conversation import DEFAULT_CONVERSATION_CHANNEL, LIVE2D_CONVERSATION_CHANNEL
from app.live2d_proactive import public as live2d_proactive
from app.contracts.live2d import Live2DProactiveSource, Live2DProactiveTriggerType
from app.live2d_proactive.contracts import Live2DProactiveFrequencyConfig
from app.live2d_proactive.public import (
    Live2DProactiveDecider,
    ProactiveMessageAttemptResult,
    resolve_live2d_proactive_frequency,
)
from app.contracts.message import MessageWindowCache
from app.message.public import (
    InboundMessageFactory,
    MessageEventPublisherPort,
    MessageEventStream,
    RedisMessageWindowCache,
    SSEEventPublisher,
    resolve_merge_window_seconds,
)
from app.models.auth import User


TraceIdNormalizer: TypeAlias = Callable[[object], str]
MergeWindowResolver: TypeAlias = Callable[[object | None], int]
FrequencyResolver: TypeAlias = Callable[[object | None], Live2DProactiveFrequencyConfig]


class ConversationFacadePort(Protocol):
    async def get_conversation_messages(self, **kwargs: Any) -> ConversationMessagesResult: ...

    async def clear_conversation_messages(self, **kwargs: Any) -> ClearConversationMessagesResult: ...

    async def enqueue_user_message(self, **kwargs: Any) -> QueueMessageResult: ...


class ProactiveUseCasesPort(Protocol):
    async def enqueue_live2d_proactive_message(
        self,
        **kwargs: Any,
    ) -> ProactiveMessageAttemptResult: ...


class ChatFlowService:
    """聊天入口服务，负责把同步 HTTP 请求转换成异步消息处理任务。

    这个类处在 API 和后台 worker 之间：API 调用它完成权限校验、会话创建、用户消息落库，
    然后把标准化后的 InboundUserMessageCommand 写入 Redis 合并窗口。模型调用、分段发送
    和记忆抽取都不在这里执行。
    """

    def __init__(
        self,
        *,
        conversation_facade: ConversationFacadePort | None = None,
        proactive_use_cases: ProactiveUseCasesPort | None = None,
        message_factory: InboundMessageFactory | None = None,
        window_cache: MessageWindowCache | None = None,
        publisher: MessageEventPublisherPort | None = None,
        event_stream: MessageEventStream | None = None,
        proactive_decider: Live2DProactiveDecider | None = None,
        trace_id_normalizer: TraceIdNormalizer | None = None,
        merge_window_resolver: MergeWindowResolver | None = None,
        frequency_resolver: FrequencyResolver | None = None,
    ) -> None:
        """创建聊天流转所需的入站工厂、窗口缓存和 SSE。"""
        self._conversation_facade = (
            conversation_facade if conversation_facade is not None else conversation_history
        )
        self._proactive_use_cases = (
            proactive_use_cases if proactive_use_cases is not None else live2d_proactive
        )
        self._factory = message_factory if message_factory is not None else InboundMessageFactory()
        self._window_cache = window_cache if window_cache is not None else RedisMessageWindowCache()

        if event_stream is not None:
            event_stream_publisher = event_stream.publisher
            if publisher is not None and publisher is not event_stream_publisher:
                raise ValueError("publisher must match event_stream.publisher")
            effective_publisher = event_stream_publisher
            effective_event_stream = event_stream
        else:
            effective_publisher = publisher if publisher is not None else SSEEventPublisher()
            effective_event_stream = MessageEventStream(effective_publisher)

        self._publisher = effective_publisher
        self._event_stream = effective_event_stream
        self._proactive_decider = (
            proactive_decider if proactive_decider is not None else Live2DProactiveDecider()
        )
        self._trace_id_normalizer = (
            trace_id_normalizer if trace_id_normalizer is not None else normalize_trace_id
        )
        self._merge_window_resolver = (
            merge_window_resolver
            if merge_window_resolver is not None
            else resolve_merge_window_seconds
        )
        self._frequency_resolver = (
            frequency_resolver
            if frequency_resolver is not None
            else resolve_live2d_proactive_frequency
        )
        self._running = False

    async def startup(self) -> None:
        """启动入队链路所需的外部连接。"""
        if self._running:
            return
        await self._window_cache.startup()
        self._running = True

    async def shutdown(self) -> None:
        """关闭入队链路使用的 publisher 和 Redis window cache。"""
        self._running = False
        await self._publisher_shutdown()
        await self._window_cache.shutdown()

    async def get_conversation_messages(
        self,
        *,
        db: AsyncSession,
        current_user: User,
        character_id: int,
        limit: int,
        before_id: int | None = None,
        channel: str = DEFAULT_CONVERSATION_CHANNEL,
    ) -> ConversationMessagesResult:
        """通过会话模块读取聊天面板所需的历史分页。"""
        return await self._conversation_facade.get_conversation_messages(
            db=db,
            user_id=current_user.id,
            character_id=character_id,
            limit=limit,
            before_id=before_id,
            channel=channel,
        )

    async def clear_conversation_messages(
        self,
        *,
        db: AsyncSession,
        current_user: User,
        character_id: int,
        channel: str = DEFAULT_CONVERSATION_CHANNEL,
    ) -> ClearConversationMessagesResult:
        """通过会话模块清空消息、合并历史、Redis 突发窗口及 L1 屏幕工作记忆。"""
        result = await self._conversation_facade.clear_conversation_messages(
            db=db,
            user_id=current_user.id,
            character_id=character_id,
            channel=channel,
        )
        if result.conversation is not None:
            clear_window = getattr(self._window_cache, "clear_conversation_window", None)
            if callable(clear_window):
                try:
                    await clear_window(result.conversation.id)
                except Exception:
                    pass
        if channel == LIVE2D_CONVERSATION_CHANNEL:
            try:
                from app.services.screen_proactive_observe_service import (
                    proactive_observe_executor,
                )

                await proactive_observe_executor.working_memory_store.clear(
                    user_id=current_user.id,
                    character_id=character_id,
                )
            except Exception:
                pass
        return result

    async def enqueue_user_message(
        self,
        *,
        db: AsyncSession,
        current_user: User,
        character_id: int,
        raw_text: str,
        trace_id: str | None,
        reply_to_proactive_message_id: int | None = None,
        observation_id: str | None = None,
    ) -> QueueMessageResult:
        """通过会话模块持久化用户消息并写入共享 Redis 合并窗口。"""
        extra_kwargs: dict[str, Any] = {}
        if reply_to_proactive_message_id is not None:
            extra_kwargs["reply_to_proactive_message_id"] = reply_to_proactive_message_id
        if observation_id is not None:
            extra_kwargs["observation_id"] = observation_id
        return await self._conversation_facade.enqueue_user_message(
            db=db,
            user_id=current_user.id,
            character_id=character_id,
            raw_text=raw_text,
            trace_id=trace_id,
            message_factory=self._factory,
            window_cache=self._window_cache,
            trace_id_normalizer=self._trace_id_normalizer,
            merge_window_resolver=self._merge_window_resolver,
            **extra_kwargs,
        )

    async def enqueue_live2d_proactive_message(
        self,
        *,
        db: AsyncSession,
        current_user: User,
        character_id: int,
        candidate_id: str | None = None,
        topic: str | None,
        trace_id: str | None,
        trigger_type: Live2DProactiveTriggerType = "schedule",
        source: Live2DProactiveSource = "system_nudge",
        observation_id: str | None = None,
    ) -> ProactiveMessageAttemptResult:
        """通过主动消息模块完成生成入队、幂等校验和任务状态同步。"""
        return await self._proactive_use_cases.enqueue_live2d_proactive_message(
            db=db,
            user_id=current_user.id,
            character_id=character_id,
            candidate_id=candidate_id,
            topic=topic,
            trace_id=trace_id,
            trigger_type=trigger_type,
            source=source,
            observation_id=observation_id,
            frequency_resolver=self._frequency_resolver,
            decision_resolver=self._proactive_decider.decide,
            trace_id_normalizer=self._trace_id_normalizer,
        )

    async def stream_events(self, user_id: int, *, last_event_id: str | None = None):
        """把 Redis-backed SSE publisher 的事件流透传给 API 层。"""
        async for event in self._event_stream.stream_events(
            user_id,
            last_event_id=last_event_id,
        ):
            yield event

    async def _publisher_shutdown(self) -> None:
        """关闭 SSE publisher 使用的底层资源。"""
        await self._event_stream.shutdown()


chat_flow_service = ChatFlowService()
