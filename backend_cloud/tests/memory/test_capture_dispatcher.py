from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from uuid import uuid4

import pytest

from app.contracts.message import InboundUserMessageCommand, PendingMessageBatch
from app.contracts.runtime import RuntimeReplyResult
from app.memory.capture_dispatcher import MemoryCaptureDispatcher


def make_batch() -> PendingMessageBatch:
    received_at = datetime(2026, 5, 24, 12, 0, tzinfo=timezone.utc)
    command = InboundUserMessageCommand(
        user_id=1,
        character_id=10,
        conversation_id=100,
        user_message_id=501,
        raw_text="hello",
        normalized_text="hello",
        request_id=uuid4().hex,
        trace_id="trace-memory-dispatch",
        received_at=received_at,
    )
    return PendingMessageBatch(
        user_id=command.user_id,
        character_id=command.character_id,
        conversation_id=command.conversation_id or 100,
        request_ids=[command.request_id],
        messages=[command],
        merged_text=command.normalized_text,
        window_started_at=received_at,
        window_closed_at=received_at,
        trace_id=command.trace_id,
    )


def make_runtime_result() -> RuntimeReplyResult:
    return RuntimeReplyResult(
        raw_output_text='{"visible_text": "ok", "emotion": "calm"}',
        visible_text="ok",
        emotion="calm",
    )


@pytest.mark.asyncio
async def test_memory_capture_dispatcher_logs_failures_and_releases_task_slot(
    caplog: pytest.LogCaptureFixture,
) -> None:
    calls = 0

    class FlakyCaptureService:
        async def capture_turn_with_short_transactions(self, **_kwargs: object) -> object:
            nonlocal calls
            calls += 1
            if calls == 1:
                raise RuntimeError("capture failed")
            return object()

    dispatcher = MemoryCaptureDispatcher(
        capture_service=FlakyCaptureService(),  # type: ignore[arg-type]
        session_factory=object(),  # type: ignore[arg-type]
        max_pending_captures=1,
    )

    with caplog.at_level(logging.ERROR):
        first = dispatcher.dispatch_turn(batch=make_batch(), runtime_result=make_runtime_result())
        assert first is not None
        await first

    assert any("memory capture task failed" in rec.message for rec in caplog.records)

    second = dispatcher.dispatch_turn(batch=make_batch(), runtime_result=make_runtime_result())
    assert second is not None
    await second
    assert calls == 2


@pytest.mark.asyncio
async def test_memory_capture_dispatcher_drops_when_full_and_cancels_on_shutdown() -> None:
    blocker = asyncio.Event()
    calls: list[dict[str, object]] = []

    class BlockingCaptureService:
        async def capture_turn_with_short_transactions(self, **kwargs: object) -> object:
            calls.append(kwargs)
            await blocker.wait()
            return object()

    dispatcher = MemoryCaptureDispatcher(
        capture_service=BlockingCaptureService(),  # type: ignore[arg-type]
        session_factory=object(),  # type: ignore[arg-type]
        max_pending_captures=1,
    )

    first = dispatcher.dispatch_turn(batch=make_batch(), runtime_result=make_runtime_result())
    await asyncio.sleep(0)
    second = dispatcher.dispatch_turn(batch=make_batch(), runtime_result=make_runtime_result())

    assert first is not None
    assert second is None
    assert len(calls) == 1

    await dispatcher.shutdown()
    assert first.cancelled() is True
