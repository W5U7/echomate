from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, replace

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError
from app.crud.character import get_profile_by_character_id
from app.crud.conversation import get_conversation_by_id, list_assistant_messages_by_merge_history_id
from app.crud.merge_history import get_completed_merge_history_by_source_user_message_ids
from app.crud.message_dead_letter import create_message_dead_letter
from app.db.database import AsyncSessionLocal, import_models
from app.llm_gateway.public import LLMClientError
from app.memory.capture_dispatcher import MemoryCaptureDispatcher
from app.message.application.event_stream import (
    MessageEventPublisherPort,
    MessageEventStream,
)
from app.message.application.runtime_policies import resolve_chunk_timing
from app.message.chunking.reply_chunker import ReplyChunker
from app.contracts.message import (
    ChunkTimingConfig,
    MessageWindowCache,
    PendingMessageBatch,
    ProcessedReplyResult,
)
from app.message.processor.history_compressor import ConversationHistoryCompressor
from app.message.processor.processor import MessageProcessor
from app.message.sender.message_sender import MessageSender
from app.message.sender.payloads import build_error_payload
from app.message.sender.publisher import SSEEventPublisher
from app.message.window.redis_cache import RedisMessageWindowCache


logger = logging.getLogger(__name__)

MAX_CONCURRENCY = 8
SHUTDOWN_GRACE_SECONDS = 30.0

SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]
ChunkTimingResolver = Callable[[object | None], ChunkTimingConfig]
ModelInitializer = Callable[[], object | None]


@dataclass(slots=True)
class BatchTaskState:
    """记录已领取 batch 是否真正进入处理函数，供关闭恢复判断。"""

    batch: PendingMessageBatch
    processing_started: bool = False


class MessageWindowWorker:
    """独立的消息合并窗口 worker。

    API 进程只负责把用户消息写入 Redis 合并窗口，worker 进程负责从
    Redis 中取出已经到期的 batch，生成回复计划，并通过 Redis-backed
    SSE publisher 推送给在线客户端。

    这样拆分的原因是：消息处理和分段发送可能比较慢，如果放在 API
    请求进程里执行，会占用接口服务能力；独立 worker 可以单独启动、
    单独扩容，也可以在失败后把 batch 重新放回 Redis 等待重试。
    """

    def __init__(
        self,
        *,
        processor: MessageProcessor,
        history_compressor: ConversationHistoryCompressor,
        memory_capture_dispatcher: MemoryCaptureDispatcher,
        window_cache: MessageWindowCache | None = None,
        chunker: ReplyChunker | None = None,
        publisher: MessageEventPublisherPort | None = None,
        event_stream: MessageEventStream | None = None,
        sender: MessageSender | None = None,
        session_factory: SessionFactory = AsyncSessionLocal,
        chunk_timing_resolver: ChunkTimingResolver = resolve_chunk_timing,
        model_initializer: ModelInitializer = import_models,
        poll_interval_seconds: float | None = None,
        batch_limit: int = 20,
        max_concurrency: int | None = None,
        shutdown_grace_seconds: float | None = None,
    ) -> None:
        """组装 worker 运行所需的依赖。

        Processor、历史压缩和记忆捕获由进程 Composition Root 显式注入；
        Redis、数据库、发送与事件基础设施仍可使用默认实现或在测试中替换。

        poll_interval_seconds 控制轮询 Redis 的频率，batch_limit 控制单次最多领取
        多少个到期窗口，max_concurrency 控制整个 worker 同时处理的 batch 数量。
        shutdown_grace_seconds 是关闭时等待在途任务自然完成的最长时间。
        """
        self._window_cache = window_cache if window_cache is not None else RedisMessageWindowCache()
        self._processor = processor
        self._chunker = chunker if chunker is not None else ReplyChunker()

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
        # 显式 sender 保留既有外部组装语义，其发布资源由调用方管理；默认 sender 共享 worker publisher。
        self._sender = sender if sender is not None else MessageSender(self._publisher)
        self._history_compressor = history_compressor
        self._session_factory = session_factory
        self._chunk_timing_resolver = chunk_timing_resolver
        self._model_initializer = model_initializer
        self._memory_capture_dispatcher = memory_capture_dispatcher
        self._poll_interval_seconds = (
            poll_interval_seconds
            if poll_interval_seconds is not None
            else 0.5
        )
        self._batch_limit = batch_limit
        self._max_concurrency = int(
            MAX_CONCURRENCY if max_concurrency is None else max_concurrency
        )
        if self._max_concurrency <= 0:
            raise ValueError("max_concurrency must be positive")
        self._shutdown_grace_seconds = float(
            SHUTDOWN_GRACE_SECONDS if shutdown_grace_seconds is None else shutdown_grace_seconds
        )
        if self._shutdown_grace_seconds < 0:
            raise ValueError("shutdown_grace_seconds must not be negative")
        self._tasks: set[asyncio.Task[None]] = set()
        self._task_states: dict[asyncio.Task[None], BatchTaskState] = {}
        self._concurrency_semaphore = asyncio.Semaphore(self._max_concurrency)
        self._poll_lock = asyncio.Lock()
        self._running = False
        self._shutting_down = False

    async def startup(self) -> None:
        """启动 worker 依赖。

        import_models() 会确保 SQLAlchemy 在独立 worker 进程里也加载所有模型，
        避免 relationship 里的字符串类名无法解析。随后启动 Redis window cache，
        让 worker 可以从 Redis 读取和重排消息窗口。
        """
        self._model_initializer()
        await self._window_cache.startup()
        self._shutting_down = False
        self._running = True

    async def shutdown(self) -> None:
        """关闭 worker，并释放正在运行的任务和外部连接。

        先停止领取新 batch，再等待在途任务自然完成。超过宽限时间后才取消剩余
        任务；被取消且尚未完成回复的 batch 会重新入队，避免进程关闭时丢消息。
        最后关闭 publisher、window cache 和记忆捕获任务。
        """
        self._running = False
        self._shutting_down = True
        async with self._poll_lock:
            active_tasks = list(self._tasks)
            active_states = {task: self._task_states.get(task) for task in active_tasks}
        if active_tasks:
            _, pending_tasks = await asyncio.wait(
                active_tasks,
                timeout=self._shutdown_grace_seconds,
            )
            if pending_tasks:
                logger.warning(
                    "message worker shutdown grace expired; cancelling %s active batch task(s)",
                    len(pending_tasks),
                )
                for task in pending_tasks:
                    task.cancel()
            results = await asyncio.gather(*active_tasks, return_exceptions=True)
            for task, result in zip(active_tasks, results, strict=True):
                state = active_states.get(task)
                if task.cancelled() and state is not None and not state.processing_started:
                    await self._recover_cancelled_batch(state.batch)
                if isinstance(result, BaseException) and not isinstance(result, asyncio.CancelledError):
                    logger.error(
                        "message worker task failed while shutting down",
                        exc_info=(type(result), result, result.__traceback__),
                    )
        self._tasks.clear()
        self._task_states.clear()

        await self._event_stream.shutdown()
        await self._window_cache.shutdown()
        await self._memory_capture_dispatcher.shutdown()

    async def run_forever(self) -> None:
        """持续运行 worker 主循环。

        这是 runner.py 调用的入口。它会按固定间隔执行 poll_once()，也就是
        不断检查 Redis 中哪些 conversation 的合并窗口已经到期。把它放在
        独立进程中运行，可以让 API 服务和慢任务处理互不阻塞。
        """
        if not self._running:
            await self.startup()

        while self._running:
            await self.poll_once()
            await asyncio.sleep(self._poll_interval_seconds)

    async def poll_once(self) -> int:
        """执行一次 Redis 轮询，并为每个到期 batch 创建处理任务。

        pop_due_batches() 会从 Redis 的 due set 中领取已经到期的 conversation
        batch。领取后这里不会直接 await 逐个处理，而是用 asyncio.create_task()
        并发处理多个 batch，避免一个慢回复阻塞后面的到期消息。

        返回值是本次成功领取到的 batch 数量，主要用于测试、日志或未来健康检查。
        Redis 轮询失败会直接抛出异常，由进程管理层暴露 worker 基础设施故障。
        """
        async with self._poll_lock:
            if self._shutting_down:
                return 0
            active_count = sum(1 for task in self._tasks if not task.done())
            available_slots = self._max_concurrency - active_count
            if available_slots <= 0:
                return 0

            claim_limit = min(self._batch_limit, available_slots)
            if isinstance(self._window_cache, RedisMessageWindowCache):
                batches = await self._window_cache.pop_due_batches(
                    limit=claim_limit,
                    quarantine_invalid=True,
                )
            else:
                batches = await self._window_cache.pop_due_batches(limit=claim_limit)
            for batch in batches:
                state = BatchTaskState(batch=batch)
                task = asyncio.create_task(self._run_due_batch(state))
                self._tasks.add(task)
                self._task_states[task] = state
                task.add_done_callback(self._discard_batch_task)
            return len(batches)

    def _discard_batch_task(self, task: asyncio.Task[None]) -> None:
        """移除已经结束的 batch task 及其恢复状态。"""
        self._tasks.discard(task)
        self._task_states.pop(task, None)
        if task.cancelled():
            return
        exc = task.exception()
        if exc is not None and not self._shutting_down:
            logger.error(
                "message worker batch task failed",
                exc_info=(type(exc), exc, exc.__traceback__),
            )

    async def _run_due_batch(self, state: BatchTaskState) -> None:
        """在全局并发许可内处理一个已领取 batch。"""
        async with self._concurrency_semaphore:
            state.processing_started = True
            await self.process_due_batch(state.batch)

    async def process_due_batch(self, batch: PendingMessageBatch) -> None:
        """处理一个已经到期的 conversation batch。

        一个 batch 代表同一个 conversation 在合并窗口内收到的一组用户消息。
        这里的处理顺序是：

        1. 读取角色 profile，拿到回复策略。
        2. 调用 processor 把合并后的用户输入处理成回复结果。
        3. 调用 chunker 根据回复策略生成分段发送计划。
        4. 读取 conversation，确认目标会话仍然存在。
        5. 交给 MessageSender 写入数据库并发布 SSE 事件。
        6. 回复成功后尝试压缩旧历史；压缩失败只记录日志，不影响本次回复。

        这个函数以 batch 为单位处理，是为了保证同一个 conversation 的短时间
        多条消息只触发一次回复，同时还能保留这些原始 user_message_id 和 request_id
        供 merge_history 追踪。
        """
        request_id = batch.first_request_id()
        reply_completed = False
        try:
            source_user_message_ids = [
                command.user_message_id
                for command in batch.messages
                if command.user_message_id is not None
            ]
            supports_short_tx = (
                callable(getattr(self._processor, "prepare_turn", None))
                and callable(getattr(self._processor, "generate_turn", None))
                and callable(getattr(self._sender, "persist_reply_plan", None))
                and callable(getattr(self._sender, "publish_reply_events", None))
            )

            # 1) 短事务 A：幂等检查、读取策略与组装 Prompt（若已命中幂等则直接退出 DB 再发 SSE）
            existing_reply: tuple[int, list[object], object] | None = None
            prepared_prompt: object | None = None
            timing: object | None = None
            if supports_short_tx:
                async with self._session_factory() as read_session:
                    existing_merge_history = (
                        await get_completed_merge_history_by_source_user_message_ids(
                            db=read_session,
                            conversation_id=batch.conversation_id,
                            source_user_message_ids=source_user_message_ids,
                        )
                    )
                    profile = await get_profile_by_character_id(
                        db=read_session,
                        character_id=batch.character_id,
                    )
                    reply_strategy = profile.reply_strategy if profile is not None else None
                    timing = self._chunk_timing_resolver(reply_strategy)
                    if existing_merge_history is not None:
                        assistant_messages = await list_assistant_messages_by_merge_history_id(
                            db=read_session,
                            merge_history_id=existing_merge_history.id,
                        )
                        existing_reply = (existing_merge_history.id, assistant_messages, timing)
                    else:
                        prepared_prompt = await self._processor.prepare_turn(batch, db=read_session)  # type: ignore[attr-defined]

                if existing_reply is not None:
                    existing_id, existing_messages, existing_timing = existing_reply
                    await self._sender.send_existing_reply(
                        user_id=batch.user_id,
                        character_id=batch.character_id,
                        conversation_id=batch.conversation_id,
                        request_ids=batch.request_ids,
                        trace_id=batch.trace_id,
                        merge_history_id=existing_id,
                        assistant_messages=existing_messages,  # type: ignore[arg-type]
                        timing=existing_timing,  # type: ignore[arg-type]
                    )
                    reply_completed = True
                    return

                # 2) 纯异步 LLM 推理阶段（0 DB 连接）
                processed = await self._processor.generate_turn(  # type: ignore[attr-defined]
                    batch,
                    prompt_assembly=prepared_prompt,
                )
                plan = self._chunker.build_plan(processed, timing=timing)  # type: ignore[arg-type]

                # 3) 短事务 B：落库 prompt report 与回复分片并提交释放连接
                async with self._session_factory() as write_session:
                    save_report = getattr(self._processor, "save_prompt_report", None)
                    if callable(save_report):
                        await save_report(batch, processed=processed, db=write_session)
                    conversation = await get_conversation_by_id(
                        db=write_session,
                        conversation_id=batch.conversation_id,
                    )
                    if conversation is None:
                        raise NotFoundError("Conversation not found", code="CONVERSATION_NOT_FOUND")
                    merge_history_id, assistant_messages = await self._sender.persist_reply_plan(  # type: ignore[attr-defined]
                        db=write_session,
                        conversation=conversation,
                        plan=plan,
                        source_user_message_ids=source_user_message_ids,
                    )

                # 4) 纯异步 SSE 投递（打字节奏 sleep 不占用任何 DB 连接）
                await self._sender.publish_reply_events(  # type: ignore[attr-defined]
                    plan=plan,
                    merge_history_id=merge_history_id,
                    assistant_messages=assistant_messages,
                )
                reply_completed = True
                self._dispatch_memory_capture(batch=batch, processed=processed)
                await self._compress_history_after_reply(batch=batch)
                return

            # 兼容注入了自定义 FakeProcessor / FakeSender 的单元测试回退路径
            async with self._session_factory() as session:
                existing_merge_history = await get_completed_merge_history_by_source_user_message_ids(
                    db=session,
                    conversation_id=batch.conversation_id,
                    source_user_message_ids=source_user_message_ids,
                )
                profile = await get_profile_by_character_id(db=session, character_id=batch.character_id)
                reply_strategy = profile.reply_strategy if profile is not None else None
                timing = self._chunk_timing_resolver(reply_strategy)
                if existing_merge_history is not None:
                    assistant_messages = await list_assistant_messages_by_merge_history_id(
                        db=session,
                        merge_history_id=existing_merge_history.id,
                    )
                    await self._sender.send_existing_reply(
                        user_id=batch.user_id,
                        character_id=batch.character_id,
                        conversation_id=batch.conversation_id,
                        request_ids=batch.request_ids,
                        trace_id=batch.trace_id,
                        merge_history_id=existing_merge_history.id,
                        assistant_messages=assistant_messages,
                        timing=timing,
                    )
                    reply_completed = True
                    return

                processed = await self._processor.process(batch, db=session)
                plan = self._chunker.build_plan(processed, timing=timing)

                conversation = await get_conversation_by_id(db=session, conversation_id=batch.conversation_id)
                if conversation is None:
                    raise NotFoundError("Conversation not found", code="CONVERSATION_NOT_FOUND")

                await self._sender.send_reply_plan(
                    db=session,
                    conversation=conversation,
                    plan=plan,
                    source_user_message_ids=source_user_message_ids,
                )
                reply_completed = True
                self._dispatch_memory_capture(batch=batch, processed=processed)
                await self._compress_history_after_reply(session=session, batch=batch)
        except asyncio.CancelledError:
            if not reply_completed:
                await self._recover_cancelled_batch(batch)
            raise
        except Exception as exc:
            await self._handle_batch_error(batch=batch, request_id=request_id, exc=exc)

    def _dispatch_memory_capture(self, *, batch: PendingMessageBatch, processed: ProcessedReplyResult) -> None:
        """回复发送成功后异步触发记忆捕获，不阻塞用户收到回复。"""
        if batch.companion_mode:
            return
        runtime_result = processed.runtime_result
        if runtime_result is None:
            return
        self._memory_capture_dispatcher.dispatch_turn(
            batch=batch,
            runtime_result=replace(
                runtime_result,
                visible_text=processed.sanitized_reply_text,
            ),
        )

    async def _compress_history_after_reply(
        self,
        *,
        batch: PendingMessageBatch,
        session: AsyncSession | None = None,
    ) -> None:
        """回复成功后尝试压缩旧历史，优先使用短事务隔离摘要 LLM 调用，失败只记日志。"""
        try:
            short_compress = getattr(
                self._history_compressor,
                "compress_if_needed_with_short_transactions",
                None,
            )
            if session is None and callable(short_compress):
                await short_compress(
                    session_factory=self._session_factory,
                    conversation_id=batch.conversation_id,
                    character_id=batch.character_id,
                    user_id=batch.user_id,
                    trace_id=batch.trace_id,
                )
                return
            if session is not None:
                result = await self._history_compressor.compress_if_needed(
                    db=session,
                    conversation_id=batch.conversation_id,
                    character_id=batch.character_id,
                    user_id=batch.user_id,
                    trace_id=batch.trace_id,
                )
                if result.compressed:
                    await session.commit()
                return
            async with self._session_factory() as compress_session:
                result = await self._history_compressor.compress_if_needed(
                    db=compress_session,
                    conversation_id=batch.conversation_id,
                    character_id=batch.character_id,
                    user_id=batch.user_id,
                    trace_id=batch.trace_id,
                )
                if result.compressed:
                    await compress_session.commit()
        except Exception:
            logger.exception("history compression failed conversation_id=%s", batch.conversation_id)
            if session is not None:
                try:
                    await session.rollback()
                except Exception:
                    logger.debug("failed to rollback history compression transaction", exc_info=True)

    async def _handle_batch_error(
        self,
        *,
        batch: PendingMessageBatch,
        request_id: str,
        exc: Exception,
    ) -> None:
        """处理 batch 执行失败后的恢复动作。

        LLM Gateway 已负责 Provider 重试，因此 LLM 最终失败直接进入死信；其他
        Worker 基础设施故障仍可重排。只有确认进入死信时才发布终态 error。
        """
        logger.exception(
            "message worker failed user_id=%s character_id=%s conversation_id=%s request_id=%s",
            batch.user_id,
            batch.character_id,
            batch.conversation_id,
            request_id,
        )
        batch.retry_count += 1
        error_payload = build_error_payload(
            request_id=request_id,
            request_ids=batch.request_ids,
            character_id=batch.character_id,
            conversation_id=batch.conversation_id,
            trace_id=batch.trace_id,
            message=str(exc) or "message processing failed",
            source=batch.source,
            display_target=batch.display_target,
            trigger_type=batch.trigger_type,
            observation_id=batch.observation_id,
            companion_mode=batch.companion_mode,
        )
        terminal_failure = isinstance(exc, LLMClientError) or batch.retry_count >= 3
        try:
            if terminal_failure:
                await self._record_failed_batch(batch=batch, exc=exc)
            else:
                try:
                    await self._window_cache.requeue_batch(
                        batch,
                        window_seconds=2,
                    )
                except Exception:
                    logger.exception("failed to requeue message batch conversation_id=%s", batch.conversation_id)
                    terminal_failure = True
                    await self._record_failed_batch(batch=batch, exc=exc)
        finally:
            if terminal_failure:
                await self._event_stream.publish(
                    batch.user_id,
                    event="error",
                    data=error_payload,
                )

    async def _recover_cancelled_batch(self, batch: PendingMessageBatch) -> None:
        """Worker 关闭取消生成时立即重排尚未完成回复的 batch。"""
        try:
            await self._window_cache.requeue_batch(batch, window_seconds=0)
        except Exception as exc:
            logger.exception(
                "failed to recover cancelled message batch conversation_id=%s",
                batch.conversation_id,
            )
            recovery_error = RuntimeError("message worker shutdown recovery failed")
            recovery_error.__cause__ = exc
            await self._record_failed_batch(batch=batch, exc=recovery_error)

    async def _record_failed_batch(self, *, batch: PendingMessageBatch, exc: Exception) -> None:
        """超过最大重试次数后写入死信表，保留人工排查所需的上下文。"""
        source_user_message_ids = [
            command.user_message_id
            for command in batch.messages
            if command.user_message_id is not None
        ]
        async with self._session_factory() as session:
            await create_message_dead_letter(
                db=session,
                user_id=batch.user_id,
                character_id=batch.character_id,
                conversation_id=batch.conversation_id,
                request_ids=batch.request_ids,
                source_user_message_ids=source_user_message_ids,
                merged_text=batch.merged_text,
                trace_id=batch.trace_id,
                retry_count=batch.retry_count,
                error_message=str(exc) or "message processing failed",
            )
            await session.commit()
