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

    async def fake_list_obs(*_args: object, **_kwargs: object) -> list[SimpleNamespace]:
        return []

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(live2d_proactive_debug, "assert_character_owned", fake_owned)
    monkeypatch.setattr(live2d_proactive_debug, "list_live2d_proactive_debug_tasks", fake_list)
    monkeypatch.setattr(live2d_proactive_debug, "list_screen_observation_analyses", fake_list_obs)
    response = await live2d_proactive_debug.list_character_live2d_proactive_tasks(
        character_id=3,
        limit=20,
        db=db,  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert calls["owned"] == {"db": db, "user_id": 2, "character_id": 3}
    assert response["data"][0]["task_id"] == "task-live2d"  # type: ignore[index]


@pytest.mark.asyncio
async def test_list_and_detail_support_direct_vlm_first_screen_observation_records(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = datetime(2026, 12, 16, 12, 5, tzinfo=timezone.utc)
    obs = SimpleNamespace(
        id=99,
        observation_id="obsdirect123",
        capture_session_id="sess-1",
        trace_id="trace-direct",
        user_id=2,
        character_id=3,
        conversation_id=4,
        file_url="",
        content_type="image/webp",
        size=4096,
        width=1280,
        height=720,
        source_name="VS Code",
        app_name="Code.exe",
        captured_at=now,
        model_name="qwen3-vl-flash",
        base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
        request_json={},
        response_json={},
        raw_text='{"action":"bubble_comment"}',
        parsed_json={"action": "bubble_comment"},
        action="bubble_comment",
        summary="终端测试通过",
        activity="coding",
        visual_evidence="pytest 12 passed",
        compact_text="测试全绿啦！",
        topic_tag="testing",
        app_category="ide",
        confidence=93,
        suggested_topic="testing",
        should_comment=True,
        max_block_changed_ratio=0.58,
        local_suppressed_count=4,
        status="success",
        error_code=None,
        error_message=None,
        latency_ms=420,
        created_at=now,
        updated_at=now,
    )

    async def fake_owned(**_kwargs: object) -> object:
        return object()

    async def fake_list_tasks(*_args: object, **_kwargs: object) -> list[SimpleNamespace]:
        return [task()]

    async def fake_list_obs(*_args: object, **_kwargs: object) -> list[SimpleNamespace]:
        return [obs]

    async def fake_get_task(*_args: object, **_kwargs: object) -> None:
        return None

    async def fake_get_obs(*_args: object, **_kwargs: object) -> SimpleNamespace:
        return obs

    async def fake_none(*_args: object, **_kwargs: object) -> None:
        return None

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(live2d_proactive_debug, "assert_character_owned", fake_owned)
    monkeypatch.setattr(live2d_proactive_debug, "list_live2d_proactive_debug_tasks", fake_list_tasks)
    monkeypatch.setattr(live2d_proactive_debug, "list_screen_observation_analyses", fake_list_obs)
    monkeypatch.setattr(live2d_proactive_debug, "get_live2d_proactive_debug_task", fake_get_task)
    monkeypatch.setattr(live2d_proactive_debug, "get_screen_observation_analysis", fake_get_obs)
    monkeypatch.setattr(live2d_proactive_debug, "get_prompt_assembly_report_by_trace_id", fake_none)
    monkeypatch.setattr(live2d_proactive_debug, "get_llm_raw_output_by_trace_id", fake_none)

    listed = await live2d_proactive_debug.list_character_live2d_proactive_tasks(
        character_id=3,
        limit=20,
        db=object(),  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )
    items = listed["data"]  # type: ignore[index]
    assert [item["task_id"] for item in items] == ["obs_obsdirect123", "task-live2d"]
    assert items[0]["status"] == "completed"
    assert items[0]["source"] == "proactive_screen_observation"

    detail = await live2d_proactive_debug.get_character_live2d_proactive_task(
        character_id=3,
        task_id="obs_obsdirect123",
        db=object(),  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )
    payload = detail["data"]  # type: ignore[index]
    assert payload["task_id"] == "obs_obsdirect123"
    assert payload["has_screen_observation"] is True
    assert payload["screen_observation"]["action"] == "bubble_comment"
    assert payload["screen_observation"]["visual_evidence"] == "pytest 12 passed"
    assert "file_url" not in payload["screen_observation"]
    assert "image_available" not in payload["screen_observation"]


@pytest.mark.asyncio
async def test_task_detail_returns_not_found_without_an_event_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_owned(**_kwargs: object) -> object:
        return object()

    async def fake_get(*_args: object, **_kwargs: object) -> None:
        return None

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(live2d_proactive_debug, "assert_character_owned", fake_owned)
    monkeypatch.setattr(live2d_proactive_debug, "get_live2d_proactive_debug_task", fake_get)

    with pytest.raises(NotFoundError, match="task not found"):
        await live2d_proactive_debug.get_character_live2d_proactive_task(
            character_id=3,
            task_id="missing",
            db=object(),  # type: ignore[arg-type]
            current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
        )
