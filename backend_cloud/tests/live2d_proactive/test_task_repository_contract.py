from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

from app.db.database import import_models
from app.live2d_proactive.infrastructure import task_repository
from tests.support.fake_async_session import FakeAsyncSession


async def test_create_task_persists_the_minimal_queued_state() -> None:
    import_models()
    db = FakeAsyncSession([])
    now = datetime(2026, 7, 10, tzinfo=timezone.utc)

    row = await task_repository.create_live2d_proactive_task(
        db,  # type: ignore[arg-type]
        task_id=" task-1 ",
        candidate_id="candidate-1",
        user_id=2,
        character_id=3,
        conversation_id=4,
        source="system_nudge",
        trigger_type="schedule",
        observation_id=None,
        trace_id="trace-1",
        payload_version=1,
        execution_payload={"payload_version": 1, "batch": {}},
        max_attempts=3,
        next_retry_at=now,
    )

    assert db.added == [row]
    assert db.flush_count == 1
    assert row.task_id == "task-1"
    assert row.status == "queued"
    assert row.attempt_count == 0
    assert not hasattr(row, "final_event_id")


async def test_task_queries_keep_owner_scope_and_bounded_lists() -> None:
    task = SimpleNamespace(id=11)
    get_db = FakeAsyncSession([task])

    result = await task_repository.get_live2d_proactive_task_by_task_id(
        get_db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        task_id=" task-1 ",
    )

    assert result is task
    where = str(get_db.statements[0].whereclause)  # type: ignore[attr-defined]
    assert "user_id" in where and "character_id" in where and "task_id" in where

    list_db = FakeAsyncSession([task])
    rows = await task_repository.list_live2d_proactive_tasks(
        list_db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        limit=1000,
    )
    assert rows == [task]
    assert 100 in list_db.statements[0].compile().params.values()


async def test_latest_frequency_task_reads_only_accepted_periodic_tasks() -> None:
    task = SimpleNamespace(id=11)
    db = FakeAsyncSession([task])

    assert await task_repository.get_latest_live2d_frequency_task(
        db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
    ) is task
    statement = str(db.statements[0])
    assert "status !=" in statement
    assert "source" in statement and "trigger_type" in statement
