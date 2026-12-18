from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.character_runtime import prompt_reporter as reporter_module
from app.character_runtime.prompt_reporter import PromptReporter
from app.core.errors import UnauthorizedError
from app.db.database import engine
from app.db.retention import purge_expired_diagnostic_rows
from app.live2d_proactive.application.wakeup import notify_proactive_task_enqueued
from app.live2d_proactive.worker import proactive_worker as worker_module
from app.live2d_proactive.worker.proactive_worker import ProactiveWorker
from app.memory.capture_service import MemoryCaptureService
from app.services.auth_service import authenticate_active_user_session


def test_async_engine_configures_explicit_pool_guardrails() -> None:
    pool = engine.sync_engine.pool
    assert pool.size() == 10
    assert pool._max_overflow == 20
    assert pool._pre_ping is True
    assert pool._recycle == 1800
    assert pool._timeout == 30


@pytest.mark.asyncio
async def test_prompt_reporter_skips_writes_in_production_by_default(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []

    async def fake_report(*_args: object, **_kwargs: object) -> None:
        calls.append("report")

    async def fake_raw(*_args: object, **_kwargs: object) -> None:
        calls.append("raw")

    class FakeSession:
        @asynccontextmanager
        async def begin_nested(self):
            yield

    monkeypatch.setattr(reporter_module, "create_prompt_assembly_report", fake_report)
    monkeypatch.setattr(reporter_module, "create_llm_raw_output", fake_raw)
    result = SimpleNamespace(
        prompt_report=SimpleNamespace(trace_id="t1", user_id=1, character_id=2, conversation_id=3),
        raw_output_text="{}",
        parsed_json={},
        visible_text="hi",
        response_type="structured",
        response_metadata={},
        additional_kwargs={},
    )

    monkeypatch.setattr(reporter_module.settings, "ENV", "production")
    await PromptReporter().save(db=FakeSession(), result=result)  # type: ignore[arg-type]
    assert calls == []

    await PromptReporter(persist_in_production=True).save(db=FakeSession(), result=result)  # type: ignore[arg-type]
    assert calls == ["report", "raw"]


@pytest.mark.asyncio
async def test_purge_expired_diagnostic_rows_deletes_all_four_tables() -> None:
    executed: list[object] = []

    class FakeDB:
        async def execute(self, stmt: object) -> SimpleNamespace:
            executed.append(stmt)
            return SimpleNamespace(rowcount=len(executed))

    now = datetime(2026, 12, 18, 12, 0, tzinfo=timezone.utc)
    deleted = await purge_expired_diagnostic_rows(FakeDB(), now=now, retention_days=14)  # type: ignore[arg-type]

    assert deleted == {
        "prompt_assembly_reports": 1,
        "llm_raw_outputs": 2,
        "screen_observation_debug_records": 3,
        "live2d_proactive_tasks": 4,
    }
    assert all("DELETE FROM" in str(stmt) for stmt in executed)


@pytest.mark.asyncio
async def test_authenticate_active_user_session_validates_in_single_join_query() -> None:
    user = SimpleNamespace(id=7, account="alice", status="active")
    session = SimpleNamespace(
        session_id="sid-1",
        revoked_at=None,
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=10),
    )

    class FakeDB:
        def __init__(self, row: object) -> None:
            self.row = row
            self.statements: list[object] = []

        async def execute(self, stmt: object) -> SimpleNamespace:
            self.statements.append(stmt)
            return SimpleNamespace(first=lambda: self.row)

    ok_db = FakeDB((user, session))
    authed = await authenticate_active_user_session(db=ok_db, account="alice", session_id="sid-1")  # type: ignore[arg-type]
    assert authed is user
    assert len(ok_db.statements) == 1
    assert "LEFT OUTER JOIN user_sessions" in str(ok_db.statements[0])

    revoked_db = FakeDB((user, SimpleNamespace(session_id="sid-1", revoked_at=datetime.now(timezone.utc), expires_at=session.expires_at)))
    with pytest.raises(UnauthorizedError, match="登录会话已失效"):
        await authenticate_active_user_session(db=revoked_db, account="alice", session_id="sid-1")  # type: ignore[arg-type]


@pytest.mark.asyncio
async def test_proactive_worker_rolls_back_idle_claim_and_wakes_immediately(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []

    class FakeSession:
        async def commit(self) -> None:
            events.append("commit")

        async def rollback(self) -> None:
            events.append("rollback")

    @asynccontextmanager
    async def session_factory():
        yield FakeSession()

    async def fake_claim(*_args: object, **_kwargs: object) -> None:
        return None

    monkeypatch.setattr(worker_module, "claim_next_live2d_proactive_task", fake_claim)
    worker = ProactiveWorker(
        processor=object(),  # type: ignore[arg-type]
        session_factory=session_factory,  # type: ignore[arg-type]
        publisher=SimpleNamespace(close=lambda: asyncio.sleep(0)),  # type: ignore[arg-type]
        poll_interval_seconds=0.5,
        max_poll_interval_seconds=15.0,
    )

    claimed = await worker._claim_one()
    assert claimed is None
    assert events == ["rollback"]

    await worker.startup()
    try:
        worker._wake_event.clear()
        notify_proactive_task_enqueued()
        await asyncio.wait_for(worker._wake_event.wait(), timeout=1.0)
        assert worker._wake_event.is_set()
    finally:
        await worker.shutdown()


@pytest.mark.asyncio
async def test_memory_capture_short_transactions_hold_zero_db_during_llm_extraction() -> None:
    active_sessions = 0
    sessions_open_during_llm: list[int] = []

    class FakeSession:
        async def commit(self) -> None:
            pass

        async def rollback(self) -> None:
            pass

    @asynccontextmanager
    async def session_factory():
        nonlocal active_sessions
        active_sessions += 1
        try:
            yield FakeSession()
        finally:
            active_sessions -= 1

    class FakeExtractor:
        async def extract(self, **_kwargs: object) -> list[object]:
            sessions_open_during_llm.append(active_sessions)
            return []

    service = MemoryCaptureService(llm_extractor=FakeExtractor())  # type: ignore[arg-type]
    batch = SimpleNamespace(
        turn_kind="user",
        user_id=1,
        character_id=2,
        conversation_id=3,
        merged_text="今天写完 Wave 3 了",
        source_user_message_ids=[99],
        trace_id="trace-mem",
    )
    runtime_result = SimpleNamespace(visible_text="太棒了")
    result = await service.capture_turn_with_short_transactions(
        session_factory=session_factory,  # type: ignore[arg-type]
        batch=batch,  # type: ignore[arg-type]
        runtime_result=runtime_result,  # type: ignore[arg-type]
    )
    assert result.created_records == []
    assert sessions_open_during_llm == [0]
    assert active_sessions == 0
