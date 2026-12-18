from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.api.v1 import _debug_access, screen_observation_debug


def make_screen_observation_debug_record() -> SimpleNamespace:
    created_at = datetime(2026, 6, 28, 12, 0, tzinfo=timezone.utc)
    return SimpleNamespace(
        id=1,
        observation_id="obs",
        trace_id="trace-screen",
        user_id=2,
        character_id=3,
        conversation_id=4,
        content_type="image/jpeg",
        size=128,
        width=1280,
        height=720,
        source_name="Screen 1",
        app_name="Code.exe",
        captured_at=created_at,
        model_name="qwen3-vl-flash",
        base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
        request_json={"model": "qwen3-vl-flash"},
        response_json={"choices": []},
        raw_text='{"summary":"coding"}',
        parsed_json={"summary": "coding"},
        action="bubble_comment",
        summary="用户正在写代码",
        activity="coding",
        visual_evidence="编辑器显示单测失败",
        compact_text="报错要不要一起看？",
        topic_tag="pytest",
        app_category="coding",
        confidence=95,
        suggested_topic="可以轻量关心一下当前进展",
        should_comment=True,
        analysis_mode="vlm_direct",
        status="success",
        error_code=None,
        error_message=None,
        latency_ms=123,
        created_at=created_at,
        updated_at=created_at,
    )


def test_serialize_screen_observation_debug() -> None:
    record = make_screen_observation_debug_record()

    payload = screen_observation_debug._serialize_screen_observation_debug(record).model_dump(mode="json")  # type: ignore[arg-type]

    assert payload["observation_id"] == "obs"
    assert payload["model_name"] == "qwen3-vl-flash"
    assert payload["summary"] == "用户正在写代码"
    assert payload["action"] == "bubble_comment"
    assert payload["topic_tag"] == "pytest"
    assert payload["created_at"] == record.created_at.isoformat()


@pytest.mark.asyncio
async def test_list_character_screen_observation_debug_uses_owned_character(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: dict[str, object] = {}
    record = make_screen_observation_debug_record()

    async def fake_get_owned_character(*, db, user_id, character_id):  # type: ignore[no-untyped-def]
        calls["owned"] = (db, user_id, character_id)
        return SimpleNamespace(id=character_id, user_id=user_id)

    async def fake_list_screen_observation_debug_records(db, *, user_id, character_id, limit, before_id):  # type: ignore[no-untyped-def]
        calls["list"] = (db, user_id, character_id, limit, before_id)
        return [record]

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(screen_observation_debug, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(
        screen_observation_debug,
        "list_screen_observation_analyses",
        fake_list_screen_observation_debug_records,
    )
    db = object()

    response = await screen_observation_debug.list_character_screen_observation_debug_records(
        character_id=3,
        limit=10,
        db=db,  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert calls["owned"] == (db, 2, 3)
    assert calls["list"] == (db, 2, 3, 10, None)
    assert response["data"][0]["observation_id"] == "obs"  # type: ignore[index]
