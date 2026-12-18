from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from typing import Protocol

from app.contracts.runtime import RuntimeReplyResult
from app.db.database import AsyncSessionLocal
from app.memory.capture_service import MemoryCaptureService
from app.contracts.message import PendingMessageBatch


logger = logging.getLogger(__name__)


class MemoryCaptureSession(Protocol):
    async def commit(self) -> None:
        """提交记忆捕获事务。"""

    async def rollback(self) -> None:
        """回滚记忆捕获事务。"""


SessionFactory = Callable[[], AbstractAsyncContextManager[MemoryCaptureSession]]


class MemoryCaptureDispatcher:
    """把记忆捕获从主回复链路中异步拆出去。

    worker 回复用户后立即触发捕获任务，但不等待它完成；记忆捕获失败只记录日志，
    不影响本轮回复已经发送给用户。
    """

    def __init__(
        self,
        *,
        capture_service: MemoryCaptureService,
        session_factory: SessionFactory = AsyncSessionLocal,
        max_pending_captures: int = 8,
    ) -> None:
        self._capture_service = capture_service
        self._session_factory = session_factory
        self._max_pending_captures = max(1, int(max_pending_captures))
        self._tasks: set[asyncio.Task[None]] = set()

    def dispatch_turn(
        self,
        *,
        batch: PendingMessageBatch,
        runtime_result: RuntimeReplyResult,
    ) -> asyncio.Task[None] | None:
        """在容量允许时创建后台捕获任务，过载时直接丢弃。"""
        if len(self._tasks) >= self._max_pending_captures:
            logger.warning(
                "memory capture dropped because dispatcher is full user_id=%s character_id=%s trace_id=%s",
                batch.user_id,
                batch.character_id,
                batch.trace_id,
            )
            return None
        task = asyncio.create_task(self._capture_turn(batch=batch, runtime_result=runtime_result))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    async def shutdown(self) -> None:
        """取消未完成的捕获任务并等待它们退出。"""
        tasks = list(self._tasks)
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def _capture_turn(
        self,
        *,
        batch: PendingMessageBatch,
        runtime_result: RuntimeReplyResult,
    ) -> None:
        """优先通过短事务模式执行记忆捕获（LLM 期间不持连接），兼容自定义 FakeCaptureService。"""
        try:
            short_tx = getattr(self._capture_service, "capture_turn_with_short_transactions", None)
            if callable(short_tx):
                await short_tx(
                    session_factory=self._session_factory,
                    batch=batch,
                    runtime_result=runtime_result,
                )
                return
            async with self._session_factory() as session:
                try:
                    await self._capture_service.capture_turn(
                        db=session,
                        batch=batch,
                        runtime_result=runtime_result,
                    )
                    await session.commit()
                except asyncio.CancelledError:
                    await session.rollback()
                    raise
                except Exception:
                    await session.rollback()
                    raise
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception(
                "memory capture task failed user_id=%s character_id=%s conversation_id=%s trace_id=%s",
                batch.user_id,
                batch.character_id,
                batch.conversation_id,
                batch.trace_id,
            )
