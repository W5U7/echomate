"""诊断与终态任务表的周期性 TTL 清理任务。"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager, suppress
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import AsyncSessionLocal
from app.models.debug import LLMRawOutput, PromptAssemblyReportRecord
from app.models.live2d_proactive_task import Live2DProactiveTask
from app.models.screen_observation_debug import ScreenObservationDebugRecord


logger = logging.getLogger(__name__)

DEFAULT_DIAGNOSTIC_RETENTION_DAYS = 14
DEFAULT_RETENTION_INTERVAL_SECONDS = 6 * 3600.0
DEFAULT_RETENTION_INITIAL_DELAY_SECONDS = 60.0
TERMINAL_PROACTIVE_TASK_STATUSES = ("completed", "failed", "skipped")


async def purge_expired_diagnostic_rows(
    db: AsyncSession,
    *,
    now: datetime | None = None,
    retention_days: int = DEFAULT_DIAGNOSTIC_RETENTION_DAYS,
) -> dict[str, int]:
    """清理超过保留期的诊断审计记录与终态主动任务记录。"""
    checked_at = now or datetime.now(timezone.utc)
    cutoff = checked_at - timedelta(days=max(1, int(retention_days)))

    statements = (
        (
            "prompt_assembly_reports",
            delete(PromptAssemblyReportRecord).where(PromptAssemblyReportRecord.created_at < cutoff),
        ),
        (
            "llm_raw_outputs",
            delete(LLMRawOutput).where(LLMRawOutput.created_at < cutoff),
        ),
        (
            "screen_observation_debug_records",
            delete(ScreenObservationDebugRecord).where(
                ScreenObservationDebugRecord.created_at < cutoff
            ),
        ),
        (
            "live2d_proactive_tasks",
            delete(Live2DProactiveTask).where(
                Live2DProactiveTask.status.in_(TERMINAL_PROACTIVE_TASK_STATUSES),
                Live2DProactiveTask.created_at < cutoff,
            ),
        ),
    )
    deleted: dict[str, int] = {}
    for table_name, stmt in statements:
        result = await db.execute(stmt)
        deleted[table_name] = int(result.rowcount or 0)
    return deleted


class DiagnosticRetentionWorker:
    """后台低频 TTL 清理协程，随 FastAPI lifespan 启停。"""

    def __init__(
        self,
        *,
        session_factory: Callable[[], AbstractAsyncContextManager[AsyncSession]] = AsyncSessionLocal,
        retention_days: int = DEFAULT_DIAGNOSTIC_RETENTION_DAYS,
        interval_seconds: float = DEFAULT_RETENTION_INTERVAL_SECONDS,
        initial_delay_seconds: float = DEFAULT_RETENTION_INITIAL_DELAY_SECONDS,
    ) -> None:
        self._session_factory = session_factory
        self._retention_days = max(1, int(retention_days))
        self._interval_seconds = max(1.0, float(interval_seconds))
        self._initial_delay_seconds = max(0.0, float(initial_delay_seconds))
        self._task: asyncio.Task[None] | None = None

    async def startup(self) -> None:
        if self._task is not None and not self._task.done():
            return
        self._task = asyncio.create_task(self._run_loop(), name="diagnostic-retention-worker")

    async def shutdown(self) -> None:
        if self._task is None:
            return
        self._task.cancel()
        with suppress(asyncio.CancelledError):
            await self._task
        self._task = None

    async def run_once(self) -> dict[str, int]:
        async with self._session_factory() as session:
            try:
                deleted = await purge_expired_diagnostic_rows(
                    session,
                    retention_days=self._retention_days,
                )
                await session.commit()
                return deleted
            except Exception:
                await session.rollback()
                raise

    async def _run_loop(self) -> None:
        if self._initial_delay_seconds > 0:
            await asyncio.sleep(self._initial_delay_seconds)
        while True:
            try:
                deleted = await self.run_once()
                total = sum(deleted.values())
                if total > 0:
                    logger.info("diagnostic retention purged rows=%s", deleted)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("diagnostic retention cleanup failed")
            await asyncio.sleep(self._interval_seconds)
