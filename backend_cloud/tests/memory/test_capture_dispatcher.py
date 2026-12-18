from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from uuid import uuid4

import pytest

from app.contracts.runtime import RuntimeReplyResult
from app.memory.capture_dispatcher import MemoryCaptureDispatcher
from app.contracts.message import InboundUserMessageCommand, PendingMessageBatch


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


class FakeSession:
    def __init__(self) -> None:
        self.commit_count = 0
        self.rollback_count = 0

    async def commit(self) -> None:
        self.commit_count += 1

    async def rollback(self) -> None:
        self.rollback_count += 1


class FakeSessionContext:
    def __init__(self, session: FakeSession) -> None:
        self.session = session

    async def __aenter__(self) -> FakeSession:
        return self.session

    async def __aexit__(self, exc_type: object, exc: object, tb: object) -> None:
        return None


class FakeCaptureService:
    def __init__(self, *, fail: bool = False) -> None:
        self.fail = fail
        self.calls: list[dict[str, object]] = []

    async def capture_turn_with_short_transactions(
        self,
        *,
        session_factory: object,
        batch: PendingMessageBatch,
        runtime_result: RuntimeReplyResult,
    ) -> object:
        async with session_factory() as db:  # type: ignore[operator]
            self.calls.append({"db": db, "batch": batch, "runtime_result": runtime_result})
            try:
                if self.fail:
                    raise RuntimeError("capture failed")
                await db.commit()
                return object()
            except Exception:
                await db.rollback()
                raise


@pytest.mark.asyncio
async def test_memory_capture_dispatcher_runs_capture_in_own_session_and_commits() -> None:
    session = FakeSession()
    service = FakeCaptureService()
    dispatcher = MemoryCaptureDispatcher(
        capture_service=service,  # type: ignore[arg-type]
        session_factory=lambda: FakeSessionContext(session),
    )
    batch = make_batch()
    runtime_result = make_runtime_result()

    await dispatcher.dispatch_turn(batch=batch, runtime_result=runtime_result)

    assert service.calls == [{"db": session, "batch": batch, "runtime_result": runtime_result}]
    assert session.commit_count == 1
    assert session.rollback_count == 0


@pytest.mark.asyncio
async def test_memory_capture_dispatcher_rolls_back_capture_failure() -> None:
    session = FakeSession()
    service = FakeCaptureService(fail=True)
    dispatcher = MemoryCaptureDispatcher(
        capture_service=service,  # type: ignore[arg-type]
        session_factory=lambda: FakeSessionContext(session),
    )

    await dispatcher.dispatch_turn(batch=make_batch(), runtime_result=make_runtime_result())

    assert session.commit_count == 0
    assert session.rollback_count == 1


@pytest.mark.asyncio
async def test_memory_capture_dispatcher_drops_work_when_capacity_is_full() -> None:
    blocker = asyncio.Event()

    class BlockingCaptureService(FakeCaptureService):
        async def capture_turn_with_short_transactions(self, **kwargs: object) -> object:
            self.calls.append(kwargs)
            await blocker.wait()
            return object()

    service = BlockingCaptureService()
    dispatcher = MemoryCaptureDispatcher(
        capture_service=service,  # type: ignore[arg-type]
        session_factory=lambda: FakeSessionContext(FakeSession()),
        max_pending_captures=1,
    )

    first = dispatcher.dispatch_turn(batch=make_batch(), runtime_result=make_runtime_result())
    await asyncio.sleep(0)
    second = dispatcher.dispatch_turn(batch=make_batch(), runtime_result=make_runtime_result())

    assert first is not None
    assert second is None
    blocker.set()
    await first
    assert len(service.calls) == 1
