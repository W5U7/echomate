"""Persistent database-backed worker for Live2D proactive generation."""

from __future__ import annotations

import asyncio
import logging
import os
import socket
from collections.abc import Callable
from contextlib import suppress
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from app.db.database import AsyncSessionLocal, import_models
from app.live2d_proactive.application._processing_ports import (
    AsyncSessionFactory,
    ChunkTimingResolver,
    MemoryCaptureDispatcherPort,
    MessageProcessorPort,
    MessageSenderPort,
    ReplyChunkerPort,
    ReplyGuardEvaluator,
    SSEEventPublisherPort,
)
from app.live2d_proactive.application.execution_payload import (
    deserialize_proactive_batch,
)
from app.live2d_proactive.application.generation_processing import (
    generate_claimed_live2d_proactive_reply,
)
from app.live2d_proactive.application.wakeup import (
    register_proactive_wakeup,
    unregister_proactive_wakeup,
)
from app.live2d_proactive.domain.reply_guard import ProactiveReplyGuard
from app.live2d_proactive.domain.retry_policy import (
    ProactiveLeaseLostError,
    decide_proactive_retry,
)
from app.live2d_proactive.infrastructure.worker_repository import (
    ClaimedProactiveTask,
    claim_next_live2d_proactive_task,
    complete_claimed_live2d_proactive_task,
    fail_claimed_live2d_proactive_task,
    has_current_live2d_proactive_lease,
    renew_live2d_proactive_lease,
    retry_claimed_live2d_proactive_task,
    skip_claimed_live2d_proactive_task,
)
from app.message.public import (
    MessageSender,
    ReplyChunker,
    SSEEventPublisher,
    build_error_payload,
    resolve_chunk_timing,
)


logger = logging.getLogger(__name__)

POLL_INTERVAL_SECONDS = 0.5
MAX_POLL_INTERVAL_SECONDS = 15.0
LEASE_SECONDS = 60.0
HEARTBEAT_SECONDS = 15.0
MAX_CONCURRENCY = 4
SHUTDOWN_GRACE_SECONDS = 30.0


class ProactiveWorker:
    """Poll, claim and execute durable proactive tasks with fenced leases."""

    def __init__(
        self,
        *,
        processor: MessageProcessorPort,
        session_factory: AsyncSessionFactory = AsyncSessionLocal,
        reply_guard_evaluator: ReplyGuardEvaluator | None = None,
        chunker: ReplyChunkerPort | None = None,
        sender: MessageSenderPort | None = None,
        publisher: SSEEventPublisherPort | None = None,
        chunk_timing_resolver: ChunkTimingResolver = resolve_chunk_timing,
        memory_capture_dispatcher: MemoryCaptureDispatcherPort | None = None,
        owns_memory_capture_dispatcher: bool = True,
        model_initializer: Callable[[], object | None] = import_models,
        worker_id: str | None = None,
        poll_interval_seconds: float | None = None,
        max_poll_interval_seconds: float | None = None,
        lease_seconds: float | None = None,
        heartbeat_seconds: float | None = None,
        max_concurrency: int | None = None,
        shutdown_grace_seconds: float | None = None,
    ) -> None:
        self._session_factory = session_factory
        self._processor = processor
        guard = ProactiveReplyGuard()
        self._reply_guard_evaluator = reply_guard_evaluator or guard.evaluate
        self._chunker = chunker or ReplyChunker()
        self._owns_publisher = publisher is None
        self._publisher = publisher or SSEEventPublisher()
        self._sender = sender or MessageSender(self._publisher)  # type: ignore[arg-type]
        self._chunk_timing_resolver = chunk_timing_resolver
        self._memory_capture_dispatcher = memory_capture_dispatcher
        self._owns_memory_capture_dispatcher = owns_memory_capture_dispatcher
        self._model_initializer = model_initializer
        self._worker_id = (worker_id or _default_worker_id()).strip()[:128]
        if not self._worker_id:
            raise ValueError("worker_id must not be empty")
        self._poll_interval_seconds = float(
            POLL_INTERVAL_SECONDS if poll_interval_seconds is None else poll_interval_seconds
        )
        self._max_poll_interval_seconds = max(
            self._poll_interval_seconds,
            float(
                MAX_POLL_INTERVAL_SECONDS
                if max_poll_interval_seconds is None
                else max_poll_interval_seconds
            ),
        )
        self._wake_event = asyncio.Event()
        self._lease_seconds = float(
            LEASE_SECONDS if lease_seconds is None else lease_seconds
        )
        self._heartbeat_seconds = float(
            HEARTBEAT_SECONDS if heartbeat_seconds is None else heartbeat_seconds
        )
        self._max_concurrency = int(
            MAX_CONCURRENCY if max_concurrency is None else max_concurrency
        )
        self._shutdown_grace_seconds = float(
            SHUTDOWN_GRACE_SECONDS if shutdown_grace_seconds is None else shutdown_grace_seconds
        )
        if self._poll_interval_seconds <= 0:
            raise ValueError("poll_interval_seconds must be positive")
        if self._lease_seconds <= 0 or not 0 < self._heartbeat_seconds < self._lease_seconds:
            raise ValueError("heartbeat_seconds must be positive and shorter than lease_seconds")
        if self._max_concurrency <= 0:
            raise ValueError("max_concurrency must be positive")
        if self._shutdown_grace_seconds < 0:
            raise ValueError("shutdown_grace_seconds must not be negative")
        self._loop_task: asyncio.Task[None] | None = None
        self._tasks: set[asyncio.Task[None]] = set()
        self._poll_lock = asyncio.Lock()
        self._running = False
        self._shutting_down = False

    async def startup(self) -> None:
        if self._running:
            return
        self._model_initializer()
        self._shutting_down = False
        self._running = True
        self._wake_event.clear()
        register_proactive_wakeup(self._wake_event)
        self._loop_task = asyncio.create_task(
            self.run_forever(),
            name="live2d-proactive-worker-loop",
        )

    async def shutdown(self) -> None:
        self._running = False
        self._shutting_down = True
        unregister_proactive_wakeup(self._wake_event)
        self._wake_event.set()
        if self._loop_task is not None:
            self._loop_task.cancel()
            with suppress(asyncio.CancelledError):
                await self._loop_task
            self._loop_task = None

        active_tasks = list(self._tasks)
        if active_tasks:
            _, pending = await asyncio.wait(
                active_tasks,
                timeout=self._shutdown_grace_seconds,
            )
            for task in pending:
                task.cancel()
            await asyncio.gather(*active_tasks, return_exceptions=True)
        self._tasks.clear()
        if self._owns_memory_capture_dispatcher and self._memory_capture_dispatcher is not None:
            shutdown_capture = getattr(self._memory_capture_dispatcher, "shutdown", None)
            if callable(shutdown_capture):
                await shutdown_capture()
        if self._owns_publisher:
            shutdown = getattr(self._publisher, "shutdown", None)
            if callable(shutdown):
                await shutdown()

    async def run_forever(self) -> None:
        idle_delay = self._poll_interval_seconds
        while self._running:
            self._wake_event.clear()
            try:
                claimed_count = await self.poll_once()
            except asyncio.CancelledError:
                raise
            except Exception:
                claimed_count = 0
                logger.exception("failed to poll Live2D proactive tasks")
            if claimed_count > 0:
                idle_delay = self._poll_interval_seconds
                continue
            try:
                await asyncio.wait_for(self._wake_event.wait(), timeout=idle_delay)
                idle_delay = self._poll_interval_seconds
            except TimeoutError:
                idle_delay = min(self._max_poll_interval_seconds, idle_delay * 2.0)

    async def poll_once(self) -> int:
        async with self._poll_lock:
            if self._shutting_down:
                return 0
            available_slots = self._max_concurrency - sum(
                1 for task in self._tasks if not task.done()
            )
            claimed_count = 0
            for _ in range(max(0, available_slots)):
                claim = await self._claim_one()
                if claim is None:
                    break
                task = asyncio.create_task(
                    self._run_claim(claim),
                    name=f"live2d-proactive-{claim.task_id}",
                )
                self._tasks.add(task)
                task.add_done_callback(self._discard_task)
                claimed_count += 1
            return claimed_count

    async def _claim_one(self) -> ClaimedProactiveTask | None:
        async with self._session_factory() as session:
            try:
                claim = await claim_next_live2d_proactive_task(
                    session,
                    lease_owner=self._worker_id,
                    lease_seconds=self._lease_seconds,
                )
                if claim is None:
                    await session.rollback()
                else:
                    await session.commit()
                return claim
            except Exception:
                await session.rollback()
                raise

    def _discard_task(self, task: asyncio.Task[None]) -> None:
        self._tasks.discard(task)
        if task.cancelled():
            return
        exc = task.exception()
        if exc is not None and not self._shutting_down:
            logger.error(
                "Live2D proactive task crashed",
                exc_info=(type(exc), exc, exc.__traceback__),
            )

    async def _run_claim(self, claim: ClaimedProactiveTask) -> None:
        lease_lost = asyncio.Event()
        heartbeat = asyncio.create_task(
            self._heartbeat(claim, lease_lost),
            name=f"live2d-proactive-heartbeat-{claim.task_id}",
        )
        try:
            batch = deserialize_proactive_batch(claim.execution_payload)

            async def lease_guard() -> None:
                await self._assert_lease(claim, lease_lost)

            result = await generate_claimed_live2d_proactive_reply(
                task_id=claim.task_id,
                batch=batch,
                session_factory=self._session_factory,
                processor=self._processor,
                reply_guard_evaluator=self._reply_guard_evaluator,
                chunker=self._chunker,
                sender=self._sender,
                chunk_timing_resolver=self._chunk_timing_resolver,
                lease_guard=lease_guard,
                memory_capture_dispatcher=self._memory_capture_dispatcher,
            )
            await lease_guard()
            if result.status == "skipped":
                applied = await self._write_skipped(claim, result)
            else:
                if result.merge_history_id is None:
                    raise RuntimeError("proactive reply completed without merge history")
                applied = await self._write_completed(claim, result)
            if not applied:
                raise ProactiveLeaseLostError("lease lost before final task write")
        except asyncio.CancelledError:
            await self._retry_after_shutdown(claim)
            raise
        except ProactiveLeaseLostError:
            logger.warning("lease lost for Live2D proactive task task_id=%s", claim.task_id)
        except Exception as exc:
            await self._handle_failure(claim, exc)
        finally:
            heartbeat.cancel()
            with suppress(asyncio.CancelledError):
                await heartbeat

    async def _heartbeat(
        self,
        claim: ClaimedProactiveTask,
        lease_lost: asyncio.Event,
    ) -> None:
        while True:
            await asyncio.sleep(self._heartbeat_seconds)
            async with self._session_factory() as session:
                renewed = await renew_live2d_proactive_lease(
                    session,
                    task_id=claim.task_id,
                    lease_owner=claim.lease_owner,
                    lease_token=claim.lease_token,
                    lease_seconds=self._lease_seconds,
                )
                if not renewed:
                    await session.rollback()
                    lease_lost.set()
                    return
                await session.commit()

    async def _assert_lease(
        self,
        claim: ClaimedProactiveTask,
        lease_lost: asyncio.Event,
    ) -> None:
        if lease_lost.is_set():
            raise ProactiveLeaseLostError("proactive task lease was replaced")
        async with self._session_factory() as session:
            current = await has_current_live2d_proactive_lease(
                session,
                task_id=claim.task_id,
                lease_owner=claim.lease_owner,
                lease_token=claim.lease_token,
            )
        if not current:
            lease_lost.set()
            raise ProactiveLeaseLostError("proactive task lease expired")

    async def _write_completed(self, claim: ClaimedProactiveTask, result: object) -> bool:
        async with self._session_factory() as session:
            applied = await complete_claimed_live2d_proactive_task(
                session,
                claim=claim,
                merge_history_id=result.merge_history_id,  # type: ignore[attr-defined]
            )
            if applied:
                await session.commit()
            else:
                await session.rollback()
            return applied

    async def _write_skipped(self, claim: ClaimedProactiveTask, result: object) -> bool:
        async with self._session_factory() as session:
            applied = await skip_claimed_live2d_proactive_task(
                session,
                claim=claim,
                reason=result.skip_reason or "duplicate_content",  # type: ignore[attr-defined]
                similarity=result.similarity,  # type: ignore[attr-defined]
                matched_merge_history_id=result.matched_merge_history_id,  # type: ignore[attr-defined]
            )
            if applied:
                await session.commit()
            else:
                await session.rollback()
            return applied

    async def _handle_failure(self, claim: ClaimedProactiveTask, exc: Exception) -> None:
        error_type = type(exc).__name__
        error_message = str(exc) or "live2d proactive message failed"
        decision = decide_proactive_retry(
            exc,
            attempt_count=claim.attempt_count,
            max_attempts=claim.max_attempts,
        )
        if decision.retryable and decision.delay_seconds is not None:
            next_retry_at = datetime.now(timezone.utc) + timedelta(
                seconds=decision.delay_seconds
            )
            async with self._session_factory() as session:
                applied = await retry_claimed_live2d_proactive_task(
                    session,
                    claim=claim,
                    error_type=error_type,
                    error_message=error_message,
                    next_retry_at=next_retry_at,
                )
                if applied:
                    await session.commit()
                else:
                    await session.rollback()
            return

        async with self._session_factory() as session:
            applied = await fail_claimed_live2d_proactive_task(
                session,
                claim=claim,
                error_type=error_type,
                error_message=error_message,
            )
            if applied:
                await session.commit()
            else:
                await session.rollback()
        if applied:
            await self._publish_terminal_error(claim, error_message)

    async def _retry_after_shutdown(self, claim: ClaimedProactiveTask) -> None:
        with suppress(Exception):
            async with self._session_factory() as session:
                applied = await retry_claimed_live2d_proactive_task(
                    session,
                    claim=claim,
                    error_type="WorkerShutdown",
                    error_message="Worker stopped before proactive task completed",
                    next_retry_at=datetime.now(timezone.utc),
                )
                if applied:
                    await session.commit()
                else:
                    await session.rollback()

    async def _publish_terminal_error(
        self,
        claim: ClaimedProactiveTask,
        message: str,
    ) -> None:
        try:
            batch = deserialize_proactive_batch(claim.execution_payload)
            await self._publisher.publish(
                claim.user_id,
                event="error",
                data=build_error_payload(
                    request_id=batch.first_request_id(),
                    request_ids=batch.request_ids,
                    character_id=claim.character_id,
                    conversation_id=claim.conversation_id,
                    trace_id=batch.trace_id,
                    message=message,
                    source=batch.source,
                    display_target=batch.display_target,
                    trigger_type=batch.trigger_type,
                    observation_id=batch.observation_id,
                    companion_mode=batch.companion_mode,
                ),
            )
        except Exception:
            logger.exception(
                "failed to publish terminal proactive error task_id=%s",
                claim.task_id,
            )


def _default_worker_id() -> str:
    return f"{socket.gethostname()}:{os.getpid()}:{uuid4().hex[:8]}"


__all__ = ["ProactiveWorker"]
