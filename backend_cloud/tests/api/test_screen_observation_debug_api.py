from __future__ import annotations

from datetime import datetime, timezone
from threading import get_ident
from types import SimpleNamespace

import pytest
from fastapi.responses import FileResponse

from app.api.v1 import _debug_access, screen_observation_debug
from app.core.errors import AppError
from app.schemas.debug_model import ScreenObservationImageBatchDeleteRequest


def make_screen_observation_debug_record() -> SimpleNamespace:
    created_at = datetime(2026, 6, 28, 12, 0, tzinfo=timezone.utc)
    return SimpleNamespace(
        id=1,
        observation_id="obs",
        trace_id="trace-screen",
        user_id=2,
        character_id=3,
        conversation_id=4,
        file_url="/uploads/screen.png",
        content_type="image/png",
        size=128,
        width=1920,
        height=1080,
        source_name="Screen 1",
        captured_at=created_at,
        model_name="qwen3-vl-flash",
        base_url="https://dashscope.aliyuncs.com/compatible-mode/v1",
        request_json={"model": "qwen3-vl-flash"},
        response_json={"choices": []},
        raw_text='{"summary":"coding"}',
        parsed_json={"summary": "coding"},
        summary="用户正在写代码",
        activity="coding",
        confidence=95,
        suggested_topic="可以轻量关心一下当前进展",
        comparison_anchor_observation_id="obs-anchor-metric",
        provider_reference_observation_id="obs-provider-reference",
        semantic_anchor_observation_id="obs-next-anchor",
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
    assert payload["comparison_anchor_observation_id"] == "obs-anchor-metric"
    assert payload["provider_reference_observation_id"] == "obs-provider-reference"
    assert payload["semantic_anchor_observation_id"] == "obs-next-anchor"
    assert payload["created_at"] == record.created_at.isoformat()


@pytest.mark.asyncio
async def test_get_screen_observation_debug_image_checks_owner_and_disables_cache(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    record = make_screen_observation_debug_record()
    image_path = tmp_path / "screen.png"
    image_path.write_bytes(b"\x89PNG\r\n\x1a\nscreen")
    calls: dict[str, object] = {}
    event_loop_thread = get_ident()

    async def fake_get_record(db, *, user_id, observation_id):  # type: ignore[no-untyped-def]
        calls["record"] = (db, user_id, observation_id)
        return record

    def fake_load(*, user_id, character_id, observation_id):  # type: ignore[no-untyped-def]
        calls["load"] = (user_id, character_id, observation_id)
        calls["load_thread"] = get_ident()
        return SimpleNamespace(path=image_path, content_type="image/png")

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(
        screen_observation_debug,
        "get_screen_observation_analysis",
        fake_get_record,
    )
    monkeypatch.setattr(screen_observation_debug, "load_screen_observation", fake_load)
    db = object()

    response = await screen_observation_debug.get_screen_observation_debug_image(
        observation_id="obs",
        db=db,  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert isinstance(response, FileResponse)
    assert response.path == image_path
    assert response.headers["cache-control"] == "private, no-store, max-age=0"
    assert calls["record"] == (db, 2, "obs")
    assert calls["load"] == (2, 3, "obs")
    assert calls["load_thread"] != event_loop_thread


@pytest.mark.asyncio
async def test_list_character_screen_observation_debug_uses_owned_character(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: dict[str, object] = {}
    record = make_screen_observation_debug_record()
    event_loop_thread = get_ident()

    async def fake_get_owned_character(*, db, user_id, character_id):  # type: ignore[no-untyped-def]
        calls["owned"] = (db, user_id, character_id)
        return SimpleNamespace(id=character_id, user_id=user_id)

    async def fake_list_screen_observation_debug_records(db, *, user_id, character_id, limit, before_id):  # type: ignore[no-untyped-def]
        calls["list"] = (db, user_id, character_id, limit, before_id)
        return [record]

    def fake_resolve_state(**_: object) -> SimpleNamespace:
        calls["state_thread"] = get_ident()
        return SimpleNamespace(available=True, file_url="/debug/screen.png")

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(screen_observation_debug, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(
        screen_observation_debug,
        "list_screen_observation_analyses",
        fake_list_screen_observation_debug_records,
    )
    monkeypatch.setattr(
        screen_observation_debug,
        "resolve_screen_observation_image_state",
        fake_resolve_state,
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
    assert calls["state_thread"] != event_loop_thread
    assert response["data"][0]["observation_id"] == "obs"  # type: ignore[index]


@pytest.mark.asyncio
async def test_delete_screen_observation_debug_image_preserves_record(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[object, int, str]] = []

    async def fake_delete(*, db: object, user_id: int, observation_id: str) -> tuple[str, bool]:
        calls.append((db, user_id, observation_id))
        return observation_id, True

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(
        screen_observation_debug,
        "delete_screen_observation_image_service",
        fake_delete,
    )
    db = object()

    response = await screen_observation_debug.delete_screen_observation_debug_image(
        observation_id="obs",
        db=db,  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert calls == [(db, 2, "obs")]
    assert response["data"] == {"observation_id": "obs", "deleted": True, "error_code": None}


@pytest.mark.asyncio
async def test_delete_screen_observation_debug_image_rejects_pending_analysis(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def reject_delete(**_: object) -> tuple[str, bool]:
        raise AppError(
            "pending",
            code="SCREEN_OBSERVATION_IMAGE_DELETE_NOT_ALLOWED",
            status_code=409,
        )

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(
        screen_observation_debug,
        "delete_screen_observation_image_service",
        reject_delete,
    )

    with pytest.raises(AppError) as exc_info:
        await screen_observation_debug.delete_screen_observation_debug_image(
            observation_id="obs",
            db=object(),  # type: ignore[arg-type]
            current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
        )

    assert exc_info.value.code == "SCREEN_OBSERVATION_IMAGE_DELETE_NOT_ALLOWED"
    assert exc_info.value.status_code == 409


@pytest.mark.asyncio
async def test_batch_delete_deduplicates_and_reports_each_result(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    deleted: list[str] = []

    async def fake_delete(*, db: object, user_id: int, observation_id: str) -> tuple[str, bool]:
        del db
        assert user_id == 2
        if observation_id == "pending":
            raise AppError(
                "pending",
                code="SCREEN_OBSERVATION_IMAGE_DELETE_NOT_ALLOWED",
                status_code=409,
            )
        if observation_id == "missing":
            raise AppError(
                "missing",
                code="SCREEN_OBSERVATION_DEBUG_NOT_FOUND",
                status_code=404,
            )
        deleted.append(observation_id)
        return observation_id, True

    monkeypatch.setattr(_debug_access.settings, "ENV", "development")
    monkeypatch.setattr(
        screen_observation_debug,
        "delete_screen_observation_image_service",
        fake_delete,
    )

    response = await screen_observation_debug.delete_screen_observation_debug_images(
        payload=ScreenObservationImageBatchDeleteRequest(
            observation_ids=["obs", "obs", "pending", "missing"]
        ),
        db=object(),  # type: ignore[arg-type]
        current_user=SimpleNamespace(id=2),  # type: ignore[arg-type]
    )

    assert deleted == ["obs"]
    assert response["data"] == [
        {"observation_id": "obs", "deleted": True, "error_code": None},
        {
            "observation_id": "pending",
            "deleted": False,
            "error_code": "SCREEN_OBSERVATION_IMAGE_DELETE_NOT_ALLOWED",
        },
        {
            "observation_id": "missing",
            "deleted": False,
            "error_code": "SCREEN_OBSERVATION_DEBUG_NOT_FOUND",
        },
    ]
