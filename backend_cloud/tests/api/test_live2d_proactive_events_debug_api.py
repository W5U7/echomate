from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.api.v1 import _debug_access, live2d_proactive_debug
from app.core.errors import NotFoundError


def task() -> SimpleNamespace:
    now = datetime(2026, 6, 29, 12, 0, tzinfo=timezone.utc)
    return SimpleNamespace(
        id=11,
        task_id="task-live2d",
        candidate_id="candidate-live2d",
        user_id=2,
        character_id=3,
        conversation_id=4,
        status="completed",
        source="proactive_screen_observation",
        trigger_type="screen",
        observation_id=None,
        trace_id=None,
        merge_history_id=41,
        last_error_type=None,
        last_error_message=None,
        processing_started_at=now,
        completed_at=now,
        failed_at=None,
        created_at=now,
        updated_at=now,
    )


def test_task_summary_contains_the_single_durable_identity() -> None:
    row = task()
    payload = live2d_proactive_debug._serialize_task_summary(row).model_dump(mode="json")

    assert payload["task_id"] == "task-live2d"
    assert payload["created_at"] == row.created_at.isoformat()
    assert "events" not in payload
    assert "delivery_status" not in payload


@pytest.mark.asyncio
async def test_list_tasks_checks_character_ownership(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: dict[str, object] = {}
    db = object()

    async def fake_owned(**kwargs: object) -> object:
        calls["owned"] = kwargs
        return object()

    async def fake_list(*args: object, **kwargs: object) -> list[SimpleNamespace]:
        calls["list"] = (args, kwargs)
        return [task()]

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(live2d_proactive_debug, "get_owned_character", fake_owned)
    monkeypatch.setattr(live2d_proactive_debug, "list_live2d_proactive_debug_tasks", fake_list)
    response = await live2d_proactive_debug.list_character_live2d_proactive_tasks(
        character_id=3,
        limit=20,
        db=db,  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert calls["owned"] == {"db": db, "user_id": 2, "character_id": 3}
    assert response["data"][0]["task_id"] == "task-live2d"  # type: ignore[index]


@pytest.mark.asyncio
async def test_task_detail_returns_not_found_without_an_event_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_owned(**_kwargs: object) -> object:
        return object()

    async def fake_get(*_args: object, **_kwargs: object) -> None:
        return None

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(live2d_proactive_debug, "get_owned_character", fake_owned)
    monkeypatch.setattr(live2d_proactive_debug, "get_live2d_proactive_debug_task", fake_get)

    with pytest.raises(NotFoundError, match="task not found"):
        await live2d_proactive_debug.get_character_live2d_proactive_task(
            character_id=3,
            task_id="missing",
            db=object(),  # type: ignore[arg-type]
            current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
        )
