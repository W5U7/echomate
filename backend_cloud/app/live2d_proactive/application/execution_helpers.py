"""Live2D 主动交互执行器复用的有界去重缓存、后台任务池、短事务落库与历史压缩辅助。"""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from collections.abc import Callable, Coroutine
from contextlib import AbstractAsyncContextManager
import inspect
import logging
import time
from typing import Any, Generic, TypeVar

from sqlalchemy.ext.asyncio import AsyncSession

from app.message.public import ConversationHistoryCompressor, MessageSender

logger = logging.getLogger(__name__)

K = TypeVar("K")
V = TypeVar("V")
SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


class ProactiveCandidateCache(Generic[K, V]):
    """带容量上限与可选 TTL 的进程内 LRU 候选去重缓存。"""

    def __init__(
        self,
        *,
        max_size: int = 512,
        ttl_seconds: float | None = 600.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._max_size = max(1, int(max_size))
        self._ttl_seconds = float(ttl_seconds) if ttl_seconds is not None and ttl_seconds > 0 else None
        self._clock = clock
        self._entries: OrderedDict[K, tuple[V, float | None]] = OrderedDict()

    def get(self, key: K) -> V | None:
        entry = self._entries.get(key)
        if entry is None:
            return None
        value, expires_at = entry
        if expires_at is not None and self._clock() >= expires_at:
            self._entries.pop(key, None)
            return None
        self._entries.move_to_end(key)
        return value

    def set(self, key: K, value: V) -> None:
        now = self._clock()
        expires_at = (now + self._ttl_seconds) if self._ttl_seconds is not None else None
        self._entries[key] = (value, expires_at)
        self._entries.move_to_end(key)
        if len(self._entries) > self._max_size:
            self._prune_expired(now)
        while len(self._entries) > self._max_size:
            self._entries.popitem(last=False)

    def clear(self) -> None:
        self._entries.clear()

    def __len__(self) -> int:
        return len(self._entries)

    def _prune_expired(self, now: float) -> None:
        if self._ttl_seconds is None:
            return
        expired_keys = [
            key
            for key, (_, expires_at) in self._entries.items()
            if expires_at is not None and now >= expires_at
        ]
        for key in expired_keys:
            self._entries.pop(key, None)


class ProactiveTaskPool:
    """进程内受控异步后台任务池，统一管理并发信号量、等待空闲与优雅关闭。"""

    def __init__(self, *, max_concurrency: int = 4) -> None:
        self._max_concurrency = max(1, int(max_concurrency))
        self._semaphore: asyncio.Semaphore | None = None
        self._tasks: set[asyncio.Task[None]] = set()

    @property
    def tasks(self) -> set[asyncio.Task[None]]:
        return self._tasks

    def semaphore(self) -> asyncio.Semaphore:
        if self._semaphore is None:
            self._semaphore = asyncio.Semaphore(self._max_concurrency)
        return self._semaphore

    def spawn(
        self,
        coro: Coroutine[Any, Any, None],
        *,
        on_done: Callable[[asyncio.Task[None]], None] | None = None,
    ) -> asyncio.Task[None]:
        task = asyncio.create_task(coro)
        self._tasks.add(task)

        def _handle_done(finished: asyncio.Task[None]) -> None:
            self._tasks.discard(finished)
            if on_done is not None:
                on_done(finished)

        task.add_done_callback(_handle_done)
        return task

    async def wait_for_idle(self, *, timeout_seconds: float = 10.0) -> None:
        pending = list(self._tasks)
        if not pending:
            return
        await asyncio.wait_for(
            asyncio.gather(*pending, return_exceptions=True),
            timeout=timeout_seconds,
        )

    async def shutdown(
        self,
        *,
        timeout_seconds: float = 10.0,
        cancel_immediately: bool = False,
    ) -> None:
        pending = list(self._tasks)
        if pending:
            if cancel_immediately:
                for task in pending:
                    task.cancel()
                await asyncio.gather(*pending, return_exceptions=True)
            else:
                done, still_pending = await asyncio.wait(pending, timeout=timeout_seconds)
                for task in still_pending:
                    task.cancel()
                if still_pending:
                    await asyncio.gather(*still_pending, return_exceptions=True)
                for task in done:
                    _ = task.exception() if not task.cancelled() else None
        self._tasks.clear()
        self._semaphore = None


async def persist_reply_plan_in_tx(
    *,
    sender: MessageSender,
    db: AsyncSession,
    conversation: Any,
    plan: Any,
    source_user_message_ids: list[int],
    idempotency_key: str,
) -> tuple[int, list[Any]]:
    """Persist reply rows without committing when using the real MessageSender."""
    if isinstance(sender, MessageSender):
        return await sender.persist_reply_plan(
            db=db,
            conversation=conversation,
            plan=plan,
            source_user_message_ids=source_user_message_ids,
            idempotency_key=idempotency_key,
            commit=False,
        )
    return await sender.persist_reply_plan(
        db=db,
        conversation=conversation,
        plan=plan,
        source_user_message_ids=source_user_message_ids,
        idempotency_key=idempotency_key,
    )


async def publish_reply_events_with_extra(
    *,
    sender: MessageSender,
    plan: Any,
    merge_history_id: int,
    assistant_messages: list[Any],
    extra_event_fields: dict[str, object] | None = None,
) -> None:
    """向真实 MessageSender 或支持 extra_event_fields 的发送器透传主动事件扩展字段。"""
    if isinstance(sender, MessageSender):
        await sender.publish_reply_events(
            plan=plan,
            merge_history_id=merge_history_id,
            assistant_messages=assistant_messages,
            extra_event_fields=extra_event_fields,
        )
        return

    publish_fn = sender.publish_reply_events
    try:
        params = inspect.signature(publish_fn).parameters
        accepts_extra = "extra_event_fields" in params or any(
            param.kind == inspect.Parameter.VAR_KEYWORD for param in params.values()
        )
    except (TypeError, ValueError):
        accepts_extra = False

    if accepts_extra:
        await publish_fn(
            plan=plan,
            merge_history_id=merge_history_id,
            assistant_messages=assistant_messages,
            extra_event_fields=extra_event_fields,
        )
    else:
        await publish_fn(
            plan=plan,
            merge_history_id=merge_history_id,
            assistant_messages=assistant_messages,
        )


async def compress_live2d_history_if_configured(
    *,
    history_compressor: ConversationHistoryCompressor | None,
    session_factory: SessionFactory,
    conversation_id: int,
    character_id: int,
    user_id: int,
    trace_id: str | None,
) -> None:
    """桌宠主动回复投递后通过短事务尝试压缩 live2d 通道历史，失败只记日志。"""
    if history_compressor is None:
        return
    try:
        await history_compressor.compress_if_needed_with_short_transactions(
            session_factory=session_factory,
            conversation_id=conversation_id,
            character_id=character_id,
            user_id=user_id,
            trace_id=trace_id,
        )
    except Exception:
        logger.exception(
            "live2d history compression failed conversation_id=%s trace_id=%s",
            conversation_id,
            trace_id,
        )


__all__ = [
    "ProactiveCandidateCache",
    "ProactiveTaskPool",
    "compress_live2d_history_if_configured",
    "persist_reply_plan_in_tx",
    "publish_reply_events_with_extra",
]
