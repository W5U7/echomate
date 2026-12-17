from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy.dialects import postgresql

from app.contracts.message import PendingMessageBatch
from app.db.database import import_models
from app.live2d_proactive.application.execution_payload import serialize_proactive_batch
from app.live2d_proactive.application.generation_processing import (
    ProactiveProcessingResult,
)
from app.live2d_proactive.infrastructure import worker_repository
from app.live2d_proactive.infrastructure.worker_repository import ClaimedProactiveTask
from app.live2d_proactive.worker import proactive_worker as worker_module
from app.live2d_proactive.worker.proactive_worker import ProactiveWorker


class FakeSession:
    def __init__(self) -> None:
        self.commit_count = 0
        self.rollback_count = 0

    async def commit(self) -> None:
        self.commit_count += 1

    async def rollback(self) -> None:
        self.rollback_count += 1


class FakeSessionContext:
    def __init__(self, sessions: list[FakeSession]) -> None:
        self.session = FakeSession()
        sessions.append(self.session)

    async def __aenter__(self) -> FakeSession:
        return self.session

    async def __aexit__(self, *args: object) -> None:
        return None


class FakeSessionFactory:
    def __init__(self) -> None:
        self.sessions: list[FakeSession] = []

    def __call__(self) -> FakeSessionContext:
        return FakeSessionContext(self.sessions)


class FakePublisher:
    def __init__(self) -> None:
        self.events: list[tuple[int, str, dict[str, object]]] = []

    async def publish(
        self,
        user_id: int,
        *,
        event: str,
        data: dict[str, object],
    ) -> None:
        self.events.append((user_id, event, data))


def _batch() -> PendingMessageBatch:
    now = datetime(2026, 7, 18, 12, 30, tzinfo=timezone.utc)
    return PendingMessageBatch(
        user_id=1,
        character_id=2,
        conversation_id=3,
        request_ids=["request-1"],
        messages=[],
        merged_text="trusted instruction",
        window_started_at=now,
        window_closed_at=now,
        trace_id="trace-1",
        source="proactive_idle",
        display_target="live2d",
        trigger_type="idle",
        companion_mode=True,
        turn_kind="proactive",
    )


def _claim(*, payload: dict[str, object] | None = None) -> ClaimedProactiveTask:
    return ClaimedProactiveTask(
        task_id="task-1",
        user_id=1,
        character_id=2,
        conversation_id=3,
        lease_owner="worker-1",
        lease_token="lease-1",
        attempt_count=1,
        max_attempts=3,
        execution_payload=payload or serialize_proactive_batch(_batch()),
    )


def _worker(
    *,
    session_factory: FakeSessionFactory,
    publisher: FakePublisher,
    memory_capture_dispatcher: object | None = None,
) -> ProactiveWorker:
    return ProactiveWorker(
        session_factory=session_factory,  # type: ignore[arg-type]
        processor=object(),  # type: ignore[arg-type]
        reply_guard_evaluator=lambda **kwargs: object(),  # type: ignore[arg-type]
        chunker=object(),  # type: ignore[arg-type]
        sender=object(),  # type: ignore[arg-type]
        publisher=publisher,  # type: ignore[arg-type]
        memory_capture_dispatcher=memory_capture_dispatcher,  # type: ignore[arg-type]
        model_initializer=lambda: None,
        worker_id="worker-1",
        poll_interval_seconds=0.01,
        lease_seconds=60,
        heartbeat_seconds=30,
        max_concurrency=1,
        shutdown_grace_seconds=0,
    )


@pytest.mark.asyncio
async def test_worker_completes_with_fenced_task_write(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sessions = FakeSessionFactory()
    publisher = FakePublisher()
    completed: list[dict[str, object]] = []

    async def fake_generate(**kwargs: object) -> ProactiveProcessingResult:
        return ProactiveProcessingResult(
            status="completed",
            merge_history_id=20,
        )

    async def fake_has_lease(*args: object, **kwargs: object) -> bool:
        return True

    async def fake_complete(*args: object, **kwargs: object) -> bool:
        completed.append(kwargs)
        return True

    monkeypatch.setattr(worker_module, "generate_claimed_live2d_proactive_reply", fake_generate)
    monkeypatch.setattr(worker_module, "has_current_live2d_proactive_lease", fake_has_lease)
    monkeypatch.setattr(worker_module, "complete_claimed_live2d_proactive_task", fake_complete)

    await _worker(session_factory=sessions, publisher=publisher)._run_claim(_claim())

    assert len(completed) == 1
    assert completed[0]["merge_history_id"] == 20
    assert any(session.commit_count == 1 for session in sessions.sessions)


@pytest.mark.asyncio
async def test_worker_requeues_retryable_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sessions = FakeSessionFactory()
    publisher = FakePublisher()
    retries: list[dict[str, object]] = []

    async def fake_generate(**kwargs: object) -> ProactiveProcessingResult:
        raise TimeoutError("model timeout")

    async def fake_retry(*args: object, **kwargs: object) -> bool:
        retries.append(kwargs)
        return True

    monkeypatch.setattr(worker_module, "generate_claimed_live2d_proactive_reply", fake_generate)
    monkeypatch.setattr(worker_module, "retry_claimed_live2d_proactive_task", fake_retry)

    await _worker(session_factory=sessions, publisher=publisher)._run_claim(_claim())

    assert len(retries) == 1
    assert retries[0]["error_type"] == "TimeoutError"
    assert retries[0]["next_retry_at"] > datetime.now(timezone.utc)
    assert publisher.events == []


@pytest.mark.asyncio
async def test_worker_does_not_write_after_lease_loss(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sessions = FakeSessionFactory()
    publisher = FakePublisher()
    terminal_writes: list[str] = []

    async def fake_generate(**kwargs: object) -> ProactiveProcessingResult:
        await kwargs["lease_guard"]()  # type: ignore[operator]
        raise AssertionError("lease guard should stop processing")

    async def fake_has_lease(*args: object, **kwargs: object) -> bool:
        return False

    async def fail_write(*args: object, **kwargs: object) -> bool:
        terminal_writes.append("unexpected")
        return True

    monkeypatch.setattr(worker_module, "generate_claimed_live2d_proactive_reply", fake_generate)
    monkeypatch.setattr(worker_module, "has_current_live2d_proactive_lease", fake_has_lease)
    monkeypatch.setattr(worker_module, "fail_claimed_live2d_proactive_task", fail_write)
    monkeypatch.setattr(worker_module, "retry_claimed_live2d_proactive_task", fail_write)

    await _worker(session_factory=sessions, publisher=publisher)._run_claim(_claim())

    assert terminal_writes == []
    assert publisher.events == []


@pytest.mark.asyncio
async def test_claim_query_uses_skip_locked() -> None:
    import_models()
    statements: list[object] = []

    class EmptyResult:
        def scalars(self) -> "EmptyResult":
            return self

        def first(self) -> object | None:
            return None

    class CaptureSession:
        async def execute(self, statement: object) -> EmptyResult:
            statements.append(statement)
            return EmptyResult()

    claim = await worker_repository.claim_next_live2d_proactive_task(
        CaptureSession(),  # type: ignore[arg-type]
        lease_owner="worker-1",
        lease_seconds=60,
        now=datetime(2026, 7, 18, 12, 30, tzinfo=timezone.utc),
    )

    sql = str(
        statements[0].compile(  # type: ignore[union-attr]
            dialect=postgresql.dialect(),
            compile_kwargs={"literal_binds": True},
        )
    )
    assert claim is None
    assert "FOR UPDATE SKIP LOCKED" in sql
    assert "next_retry_at" in sql
    assert "lease_expires_at" in sql


@pytest.mark.asyncio
async def test_worker_passes_memory_capture_dispatcher_into_generation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sessions = FakeSessionFactory()
    publisher = FakePublisher()
    generate_kwargs: list[dict[str, object]] = []
    dispatcher = object()

    async def fake_generate(**kwargs: object) -> ProactiveProcessingResult:
        generate_kwargs.append(kwargs)
        return ProactiveProcessingResult(status="completed", merge_history_id=21)

    async def fake_has_lease(*args: object, **kwargs: object) -> bool:
        return True

    async def fake_complete(*args: object, **kwargs: object) -> bool:
        return True

    monkeypatch.setattr(worker_module, "generate_claimed_live2d_proactive_reply", fake_generate)
    monkeypatch.setattr(worker_module, "has_current_live2d_proactive_lease", fake_has_lease)
    monkeypatch.setattr(worker_module, "complete_claimed_live2d_proactive_task", fake_complete)

    await _worker(
        session_factory=sessions,
        publisher=publisher,
        memory_capture_dispatcher=dispatcher,
    )._run_claim(_claim())

    assert generate_kwargs[0]["memory_capture_dispatcher"] is dispatcher


@pytest.mark.asyncio
async def test_worker_shutdown_closes_memory_capture_dispatcher() -> None:
    sessions = FakeSessionFactory()
    publisher = FakePublisher()
    closed: list[str] = []

    class FakeDispatcher:
        async def shutdown(self) -> None:
            closed.append("capture")

    worker = _worker(
        session_factory=sessions,
        publisher=publisher,
        memory_capture_dispatcher=FakeDispatcher(),
    )
    await worker.shutdown()

    assert closed == ["capture"]


@pytest.mark.asyncio
async def test_skip_claimed_task_persists_skip_reason_similarity_and_matched_history(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = datetime(2026, 7, 18, 12, 30, tzinfo=timezone.utc)
    row = SimpleNamespace(
        status="processing",
        completed_at=None,
        failed_at=None,
        last_error_type="old",
        last_error_message="old",
        skip_reason=None,
        skip_similarity=None,
        skip_matched_merge_history_id=None,
        lease_owner="worker-1",
        lease_token="lease-1",
        lease_expires_at=now,
        updated_at=now,
    )
    flushed = 0

    class FlushDb:
        async def flush(self) -> None:
            nonlocal flushed
            flushed += 1

    async def fake_get_claimed(db: object, *, claim: ClaimedProactiveTask) -> object:
        return row

    monkeypatch.setattr(worker_repository, "_get_claimed_task", fake_get_claimed)

    applied = await worker_repository.skip_claimed_live2d_proactive_task(
        FlushDb(),  # type: ignore[arg-type]
        claim=_claim(),
        reason="duplicate_content",
        similarity=0.97,
        matched_merge_history_id=88,
        now=now,
    )

    assert applied is True
    assert flushed == 1
    assert row.status == "skipped"
    assert row.skip_reason == "duplicate_content"
    assert row.skip_similarity == 0.97
    assert row.skip_matched_merge_history_id == 88
    assert row.lease_owner is None
    assert row.lease_token is None
