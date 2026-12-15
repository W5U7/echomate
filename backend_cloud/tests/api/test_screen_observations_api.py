from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from io import BytesIO
import logging
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image

from app.api.v1 import screen_observations
from app.core.errors import AppError, NotFoundError, ValidationError
from app.schemas.screen_observation_model import (
    ScreenObservationAnalysisResponse,
    ScreenObservationCancelResponse,
    ScreenObservationPrivacyCleanupResponse,
    ScreenObservationResponse,
)
from app.services import screen_observation_service


CAPTURED_AT = datetime(2026, 7, 11, 12, 0, tzinfo=timezone.utc)
OBSERVATION_ID = "0123456789abcdef0123456789abcdef"
CAPTURE_SESSION_ID = "11111111-1111-4111-8111-111111111111"


def _png_bytes() -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (16, 9), (20, 40, 60)).save(buffer, format="PNG")
    return buffer.getvalue()


class FakeDb:
    def __init__(
        self,
        *,
        events: list[str],
        fail_on_commit: int | None = None,
        commit_error: BaseException | None = None,
    ) -> None:
        self.events = events
        self.fail_on_commit = fail_on_commit
        self.commit_error = commit_error
        self.commit_count = 0
        self.rollback_count = 0

    async def commit(self) -> None:
        self.commit_count += 1
        self.events.append("commit")
        if self.commit_count == self.fail_on_commit:
            if self.commit_error is not None:
                raise self.commit_error
            raise RuntimeError("commit failed")

    async def rollback(self) -> None:
        self.rollback_count += 1
        self.events.append("rollback")


def _stored_observation() -> SimpleNamespace:
    return SimpleNamespace(
        observation_id=OBSERVATION_ID,
        file_url=f"/api/debug/screen-observations/{OBSERVATION_ID}/image",
        content_type="image/png",
        size=128,
        width=16,
        height=9,
        source_name="Display 1",
        captured_at=CAPTURED_AT,
        path=Path("unused-screen-observation.png"),
        content=_png_bytes(),
    )


def _analysis() -> SimpleNamespace:
    return SimpleNamespace(
        model="qwen-vl-test",
        base_url="https://example.test/v1",
        request_json={"request": "value"},
        response_json={"response": "value"},
        raw_text='{"summary":"coding"}',
        parsed_json={"summary": "coding"},
        summary="The user is coding",
        activity="coding",
        confidence=91,
        suggested_topic="Ask about the current task",
    )


def _request(trace_id: object = "trace-screen") -> SimpleNamespace:
    return SimpleNamespace(state=SimpleNamespace(trace_id=trace_id))


def _model_config() -> SimpleNamespace:
    return SimpleNamespace(model="qwen-vl-test", base_url="https://example.test/v1")


def _observation_with_color(observation_id: str, color: tuple[int, int, int]) -> SimpleNamespace:
    buffer = BytesIO()
    Image.new("RGB", (16, 9), color).save(buffer, format="PNG")
    content = buffer.getvalue()
    return SimpleNamespace(
        observation_id=observation_id,
        file_url=f"/api/debug/screen-observations/{observation_id}/image",
        content_type="image/png",
        size=len(content),
        width=16,
        height=9,
        source_name="Display 1",
        captured_at=CAPTURED_AT,
        stored_at=CAPTURED_AT,
        path=Path(f"{observation_id}.png"),
        content=content,
    )


def _successful_reference(
    observation: SimpleNamespace,
    *,
    anchor_id: str | None = None,
    reuse_count: int = 0,
    streak: int = 0,
    created_at: datetime | None = None,
) -> SimpleNamespace:
    features = screen_observation_service.extract_image_features(observation.content)
    return SimpleNamespace(
        observation_id=observation.observation_id,
        summary="The user is coding",
        activity="coding",
        confidence=88,
        suggested_topic="Ask about progress",
        exact_fingerprint=screen_observation_service._exact_fingerprint(features),
        perceptual_fingerprint=features.dhash_fingerprint,
        semantic_anchor_observation_id=anchor_id or observation.observation_id,
        semantic_reuse_count=reuse_count,
        similar_streak=streak,
        created_at=created_at or datetime.now(timezone.utc),
    )


def _change_analysis(*, level: str = "major", confidence: int = 90) -> SimpleNamespace:
    return SimpleNamespace(
        model="qwen-vl-test",
        base_url="https://example.test/v1",
        request_json={"analysis_mode": "change"},
        response_json={"response": True},
        raw_text='{"change_level":"major"}',
        parsed_json={"change_level": level},
        summary="The user is reviewing test results",
        activity="testing",
        confidence=confidence,
        suggested_topic="Ask whether tests passed",
        change_level=level,
        change_summary="The view changed from code to test results",
        model_should_comment=True,
    )


async def _allow_provider_character_lock(**kwargs: object) -> None:
    assert kwargs["for_update"] is True


@pytest.mark.asyncio
async def test_upload_creates_uploaded_record_and_commits(monkeypatch: pytest.MonkeyPatch) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    stored = _stored_observation()
    debug_calls: list[dict[str, object]] = []

    async def fake_get_owned_character(**_: object) -> None:
        events.append("owned")

    async def fake_get_or_create_conversation(**_: object) -> tuple[SimpleNamespace, bool]:
        events.append("conversation")
        return SimpleNamespace(id=41), False

    async def fake_save(**_: object) -> SimpleNamespace:
        events.append("save")
        return stored

    async def fake_create(received_db: object, **kwargs: object) -> None:
        assert received_db is db
        events.append("create")
        debug_calls.append(kwargs)

    monkeypatch.setattr(screen_observation_service, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(screen_observation_service, "get_or_create_conversation", fake_get_or_create_conversation)
    monkeypatch.setattr(screen_observation_service, "save_screen_observation_upload", fake_save)
    monkeypatch.setattr(screen_observation_service, "read_screen_observation_model_config", _model_config)
    monkeypatch.setattr(screen_observation_service, "create_screen_observation_analysis", fake_create)

    result = await screen_observation_service.upload_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        trace_id="trace-screen",
        file=object(),  # type: ignore[arg-type]
        source_name="Display 1",
        captured_at=CAPTURED_AT,
        width=16,
        height=9,
        capture_session_id=CAPTURE_SESSION_ID,
    )

    assert events == ["owned", "conversation", "save", "owned", "create", "commit"]
    assert debug_calls[0]["status"] == "uploaded"
    assert debug_calls[0]["trace_id"] == "trace-screen"
    assert debug_calls[0]["observation"] is stored
    assert debug_calls[0]["capture_session_id"] == CAPTURE_SESSION_ID
    assert result.status == "uploaded"
    assert result.observation_id == OBSERVATION_ID
    assert result.capture_session_id == CAPTURE_SESSION_ID


@pytest.mark.asyncio
async def test_upload_reloads_created_conversation_before_creating_record(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events)

    async def fake_get_owned_character(**_: object) -> None:
        events.append("owned")

    async def fake_get_or_create_conversation(**_: object) -> tuple[SimpleNamespace, bool]:
        events.append("conversation")
        return SimpleNamespace(id=41), True

    async def fake_reload(**_: object) -> SimpleNamespace:
        events.append("reload")
        return SimpleNamespace(id=41)

    async def fake_save(**_: object) -> SimpleNamespace:
        events.append("save")
        return _stored_observation()

    async def fake_create(_: object, **__: object) -> None:
        events.append("create")

    monkeypatch.setattr(screen_observation_service, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(screen_observation_service, "get_or_create_conversation", fake_get_or_create_conversation)
    monkeypatch.setattr(screen_observation_service, "reload_conversation_or_raise", fake_reload)
    monkeypatch.setattr(screen_observation_service, "save_screen_observation_upload", fake_save)
    monkeypatch.setattr(screen_observation_service, "read_screen_observation_model_config", _model_config)
    monkeypatch.setattr(screen_observation_service, "create_screen_observation_analysis", fake_create)

    await screen_observation_service.upload_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        trace_id="trace-screen",
        file=object(),  # type: ignore[arg-type]
    )

    assert events == [
        "owned", "conversation", "commit", "reload", "save", "owned", "create", "commit",
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize("error_type", (RuntimeError, asyncio.CancelledError))
async def test_upload_deletes_stored_image_when_record_commit_fails_or_is_cancelled(
    monkeypatch: pytest.MonkeyPatch,
    error_type: type[BaseException],
) -> None:
    events: list[str] = []
    db = FakeDb(
        events=events,
        fail_on_commit=1,
        commit_error=error_type("commit failed"),
    )
    deleted: list[dict[str, object]] = []

    async def fake_get_owned_character(**_: object) -> None:
        return None

    async def fake_get_or_create_conversation(**_: object) -> tuple[SimpleNamespace, bool]:
        return SimpleNamespace(id=41), False

    async def fake_save(**_: object) -> SimpleNamespace:
        return _stored_observation()

    async def fake_create(_: object, **__: object) -> None:
        return None

    def fake_delete(**kwargs: object) -> bool:
        deleted.append(kwargs)
        return True

    monkeypatch.setattr(screen_observation_service, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(screen_observation_service, "get_or_create_conversation", fake_get_or_create_conversation)
    monkeypatch.setattr(screen_observation_service, "save_screen_observation_upload", fake_save)
    monkeypatch.setattr(screen_observation_service, "read_screen_observation_model_config", _model_config)
    monkeypatch.setattr(screen_observation_service, "create_screen_observation_analysis", fake_create)
    monkeypatch.setattr(screen_observation_service, "delete_screen_observation_image", fake_delete)

    with pytest.raises(error_type, match="commit failed"):
        await screen_observation_service.upload_screen_observation(
            db=db,  # type: ignore[arg-type]
            user_id=7,
            character_id=3,
            trace_id="trace-screen",
            file=object(),  # type: ignore[arg-type]
        )

    assert db.rollback_count >= 1
    assert deleted == [{"user_id": 7, "character_id": 3, "observation_id": OBSERVATION_ID}]


@pytest.mark.asyncio
async def test_upload_logs_sanitized_stage_and_rolls_back_on_unexpected_record_failure(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    deleted: list[dict[str, object]] = []

    async def fake_get_owned_character(**_: object) -> None:
        events.append("owned")

    async def fake_get_or_create_conversation(**_: object) -> tuple[SimpleNamespace, bool]:
        events.append("conversation")
        return SimpleNamespace(id=41), False

    async def fake_save(**_: object) -> SimpleNamespace:
        events.append("save")
        return _stored_observation()

    async def fake_create(_: object, **__: object) -> None:
        events.append("create")
        raise RuntimeError("private-window-title C:/private/capture.png")

    def fake_delete(**kwargs: object) -> bool:
        events.append("delete")
        deleted.append(kwargs)
        return True

    monkeypatch.setattr(screen_observation_service, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(screen_observation_service, "get_or_create_conversation", fake_get_or_create_conversation)
    monkeypatch.setattr(screen_observation_service, "save_screen_observation_upload", fake_save)
    monkeypatch.setattr(screen_observation_service, "read_screen_observation_model_config", _model_config)
    monkeypatch.setattr(screen_observation_service, "create_screen_observation_analysis", fake_create)
    monkeypatch.setattr(screen_observation_service, "delete_screen_observation_image", fake_delete)
    caplog.set_level(logging.ERROR, logger="app.services.screen_observation_service")

    with pytest.raises(RuntimeError, match="private-window-title"):
        await screen_observation_service.upload_screen_observation(
            db=db,  # type: ignore[arg-type]
            user_id=7,
            character_id=3,
            trace_id="trace-upload-failed",
            file=object(),  # type: ignore[arg-type]
        )

    assert events == ["owned", "conversation", "save", "owned", "create", "rollback", "delete"]
    assert db.rollback_count == 1
    assert deleted == [{"user_id": 7, "character_id": 3, "observation_id": OBSERVATION_ID}]
    messages = [record.getMessage() for record in caplog.records]
    assert messages == [
        "screen_observation_upload_failed trace_id=trace-upload-failed "
        "stage=debug_record_creation exception_type=RuntimeError"
    ]
    assert all(record.exc_info is None for record in caplog.records)
    assert "private-window-title" not in caplog.text
    assert "C:/private/capture.png" not in caplog.text


def _patch_analysis_context(
    monkeypatch: pytest.MonkeyPatch,
    *,
    events: list[str],
    status: str = "uploaded",
) -> tuple[SimpleNamespace, SimpleNamespace]:
    observation = _stored_observation()
    record = SimpleNamespace(
        id=9,
        observation_id=OBSERVATION_ID,
        character_id=3,
        conversation_id=41,
        status=status,
        model_name="qwen-vl-test",
        summary="The user is coding" if status == "success" else None,
        activity="coding" if status == "success" else None,
        confidence=91 if status == "success" else None,
        suggested_topic="Ask about the current task" if status == "success" else None,
        should_comment=True if status == "success" else None,
    )

    async def fake_get_owned_character(**_: object) -> None:
        events.append("owned")

    async def fake_get_or_create_conversation(**_: object) -> tuple[SimpleNamespace, bool]:
        events.append("conversation")
        return SimpleNamespace(id=41), False

    async def fake_begin(_: object, **__: object) -> SimpleNamespace:
        events.append("claim")
        if record.status == "success":
            return SimpleNamespace(record=record, analysis_token=None, replayed=True)
        if record.status != "uploaded":
            raise AppError(
                "not waiting",
                code="SCREEN_OBSERVATION_ANALYSIS_NOT_ALLOWED",
                status_code=409,
                details={"status": record.status},
            )
        record.status = "analyzing"
        return SimpleNamespace(record=record, analysis_token="claim-token", replayed=False)

    async def fake_renew(_: object, **kwargs: object) -> bool:
        events.append("renew")
        assert kwargs["record_id"] == record.id
        assert kwargs["analysis_token"] == "claim-token"
        return True

    def fake_load(**_: object) -> SimpleNamespace:
        events.append("load")
        return observation

    monkeypatch.setattr(screen_observation_service, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(screen_observation_service, "get_or_create_conversation", fake_get_or_create_conversation)
    monkeypatch.setattr(screen_observation_service, "begin_screen_observation_analysis", fake_begin)
    monkeypatch.setattr(screen_observation_service, "renew_screen_observation_analysis_claim", fake_renew)
    monkeypatch.setattr(screen_observation_service, "read_screen_observation_model_config", _model_config)
    monkeypatch.setattr(screen_observation_service, "load_screen_observation", fake_load)
    return observation, record


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("confidence", "expected_should_comment"),
    ((91, True), (59, False)),
)
async def test_analyze_updates_uploaded_record_to_success(
    monkeypatch: pytest.MonkeyPatch,
    confidence: int,
    expected_should_comment: bool,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    observation, record = _patch_analysis_context(monkeypatch, events=events)
    analysis = _analysis()
    analysis.confidence = confidence
    completed: list[dict[str, object]] = []

    async def fake_analyze(received: object) -> SimpleNamespace:
        events.append("analyze")
        assert received is observation
        return analysis

    async def fake_complete(_: object, **kwargs: object) -> SimpleNamespace:
        events.append("complete")
        completed.append(kwargs)
        record.status = "success"
        record.model_name = kwargs["model_name"]
        record.summary = kwargs["summary"]
        record.activity = kwargs["activity"]
        record.confidence = kwargs["confidence"]
        record.suggested_topic = kwargs["suggested_topic"]
        record.should_comment = kwargs["should_comment"]
        return record

    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation", fake_analyze)
    monkeypatch.setattr(screen_observation_service, "complete_screen_observation_analysis", fake_complete)

    result = await screen_observation_service.analyze_uploaded_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        observation_id=OBSERVATION_ID,
        trace_id="trace-screen",
    )

    assert events == [
        "owned", "conversation", "owned", "claim", "commit",
        "load", "owned", "renew", "commit", "analyze", "complete", "commit",
    ]
    assert completed[0]["record_id"] == record.id
    assert completed[0]["analysis_token"] == "claim-token"
    assert completed[0]["summary"] == analysis.summary
    assert completed[0]["should_comment"] is expected_should_comment
    assert completed[0]["provider_reference_observation_id"] is None
    assert result.status == "analyzed"
    assert result.should_comment is expected_should_comment


@pytest.mark.asyncio
async def test_production_analysis_drops_diagnostics_and_cleans_original(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    observation, record = _patch_analysis_context(monkeypatch, events=events)
    analysis = _analysis()
    completed: list[dict[str, object]] = []
    cleanup_calls: list[dict[str, object]] = []

    async def fake_analyze(received: object) -> SimpleNamespace:
        assert received is observation
        return analysis

    async def fake_complete(_: object, **kwargs: object) -> SimpleNamespace:
        completed.append(kwargs)
        record.status = "success"
        record.model_name = kwargs["model_name"]
        record.summary = kwargs["summary"]
        record.activity = kwargs["activity"]
        record.confidence = kwargs["confidence"]
        record.suggested_topic = kwargs["suggested_topic"]
        record.should_comment = kwargs["should_comment"]
        return record

    async def fake_cleanup(**kwargs: object) -> None:
        cleanup_calls.append(kwargs)

    monkeypatch.setattr(screen_observation_service.settings, "ENV", "production")
    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation", fake_analyze)
    monkeypatch.setattr(screen_observation_service, "complete_screen_observation_analysis", fake_complete)
    monkeypatch.setattr(
        screen_observation_service,
        "_delete_production_screen_observation_image_best_effort",
        fake_cleanup,
    )

    result = await screen_observation_service.analyze_uploaded_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        observation_id=OBSERVATION_ID,
        trace_id="trace-screen",
    )

    assert result.status == "analyzed"
    assert completed[0]["request_json"] == {}
    assert completed[0]["response_json"] == {}
    assert completed[0]["raw_text"] == ""
    assert completed[0]["parsed_json"] is None
    assert cleanup_calls == [
        {
            "db": db,
            "user_id": 7,
            "observation_id": OBSERVATION_ID,
        }
    ]


@pytest.mark.asyncio
async def test_analyze_updates_same_record_to_failed_and_rethrows(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    _, record = _patch_analysis_context(monkeypatch, events=events)
    error = ValidationError("analysis invalid", code="ANALYSIS_INVALID")
    failed: list[dict[str, object]] = []

    async def fake_analyze(_: object) -> None:
        events.append("analyze")
        raise error

    async def fake_fail(_: object, **kwargs: object) -> SimpleNamespace:
        events.append("failed")
        failed.append(kwargs)
        record.status = "failed"
        return record

    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation", fake_analyze)
    monkeypatch.setattr(screen_observation_service, "fail_screen_observation_analysis", fake_fail)

    with pytest.raises(ValidationError) as exc_info:
        await screen_observation_service.analyze_uploaded_screen_observation(
            db=db,  # type: ignore[arg-type]
            user_id=7,
            character_id=3,
            observation_id=OBSERVATION_ID,
            trace_id="trace-screen",
        )

    assert exc_info.value is error
    assert failed[0]["record_id"] == record.id
    assert failed[0]["analysis_token"] == "claim-token"
    assert failed[0]["error_code"] == "ANALYSIS_INVALID"
    assert events[-2:] == ["failed", "commit"]


@pytest.mark.asyncio
async def test_corrupt_current_image_fails_with_stable_code_without_provider(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    observation, record = _patch_analysis_context(monkeypatch, events=events)
    observation.content = b"\x89PNG\r\n\x1a\ncorrupt"
    observation.size = len(observation.content)
    failed: list[dict[str, object]] = []

    async def fail_provider(_: object) -> None:
        raise AssertionError("a corrupt current image must not reach the provider")

    async def fake_fail(_: object, **kwargs: object) -> SimpleNamespace:
        failed.append(kwargs)
        record.status = "failed"
        return record

    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation", fail_provider)
    monkeypatch.setattr(screen_observation_service, "fail_screen_observation_analysis", fake_fail)

    with pytest.raises(ValidationError) as exc_info:
        await screen_observation_service.analyze_uploaded_screen_observation(
            db=db,  # type: ignore[arg-type]
            user_id=7,
            character_id=3,
            observation_id=OBSERVATION_ID,
            trace_id="trace-screen",
        )

    assert exc_info.value.code == "SCREEN_OBSERVATION_IMAGE_DECODE_FAILED"
    assert exc_info.value.status_code == 422
    assert failed[0]["error_code"] == "SCREEN_OBSERVATION_IMAGE_DECODE_FAILED"
    assert failed[0]["error_message"] == (
        "Screen observation image could not be decoded safely"
    )
    assert "renew" not in events


@pytest.mark.asyncio
async def test_analyze_replays_persisted_success_without_calling_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    _patch_analysis_context(monkeypatch, events=events, status="success")

    result = await screen_observation_service.analyze_uploaded_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        observation_id=OBSERVATION_ID,
        trace_id="trace-screen",
    )

    assert result.observation_id == OBSERVATION_ID
    assert result.should_comment is True
    assert events == ["owned", "conversation", "owned", "claim", "commit"]


@pytest.mark.asyncio
async def test_analyze_rejects_terminal_failed_record(monkeypatch: pytest.MonkeyPatch) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    _patch_analysis_context(monkeypatch, events=events, status="failed")

    with pytest.raises(AppError) as exc_info:
        await screen_observation_service.analyze_uploaded_screen_observation(
            db=db,  # type: ignore[arg-type]
            user_id=7,
            character_id=3,
            observation_id=OBSERVATION_ID,
            trace_id="trace-screen",
        )

    assert exc_info.value.code == "SCREEN_OBSERVATION_ANALYSIS_NOT_ALLOWED"
    assert exc_info.value.status_code == 409
    assert db.commit_count == 0


@pytest.mark.asyncio
async def test_analyze_does_not_call_provider_after_lease_guard_is_lost(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    _, record = _patch_analysis_context(monkeypatch, events=events)
    provider_calls = 0

    async def fake_renew(_: object, **__: object) -> bool:
        events.append("renew-lost")
        return False

    async def fake_analyze(_: object) -> None:
        nonlocal provider_calls
        provider_calls += 1

    async def fake_fail(_: object, **kwargs: object) -> None:
        events.append("fenced-fail")
        assert kwargs["record_id"] == record.id
        return None

    monkeypatch.setattr(screen_observation_service, "renew_screen_observation_analysis_claim", fake_renew)
    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation", fake_analyze)
    monkeypatch.setattr(screen_observation_service, "fail_screen_observation_analysis", fake_fail)

    with pytest.raises(AppError) as exc_info:
        await screen_observation_service.analyze_uploaded_screen_observation(
            db=db,  # type: ignore[arg-type]
            user_id=7,
            character_id=3,
            observation_id=OBSERVATION_ID,
            trace_id="trace-screen",
        )

    assert exc_info.value.code == "SCREEN_OBSERVATION_ANALYSIS_CLAIM_LOST"
    assert provider_calls == 0
    assert "fenced-fail" in events


@pytest.mark.asyncio
async def test_completion_commit_retry_does_not_repeat_provider_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events, fail_on_commit=3)
    observation, record = _patch_analysis_context(monkeypatch, events=events)
    analysis = _analysis()
    provider_calls = 0
    completion_calls = 0

    async def fake_analyze(received: object) -> SimpleNamespace:
        nonlocal provider_calls
        provider_calls += 1
        assert received is observation
        return analysis

    async def fake_complete(_: object, **kwargs: object) -> SimpleNamespace:
        nonlocal completion_calls
        completion_calls += 1
        events.append("complete")
        record.status = "success"
        record.model_name = kwargs["model_name"]
        record.summary = kwargs["summary"]
        record.activity = kwargs["activity"]
        record.confidence = kwargs["confidence"]
        record.suggested_topic = kwargs["suggested_topic"]
        record.should_comment = kwargs["should_comment"]
        return record

    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation", fake_analyze)
    monkeypatch.setattr(screen_observation_service, "complete_screen_observation_analysis", fake_complete)

    result = await screen_observation_service.analyze_uploaded_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        observation_id=OBSERVATION_ID,
        trace_id="trace-screen",
    )

    assert result.status == "analyzed"
    assert provider_calls == 1
    assert completion_calls == 2
    assert db.commit_count == 4


@pytest.mark.asyncio
async def test_continuous_analysis_reuses_identical_screen_without_provider(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(events=[])
    previous_image = _observation_with_color("1" * 32, (20, 40, 60))
    current_image = _observation_with_color("2" * 32, (20, 40, 60))
    previous = _successful_reference(previous_image, streak=2)

    def fake_load(**kwargs: object) -> SimpleNamespace:
        assert kwargs["observation_id"] == previous.observation_id
        return previous_image

    async def fail_provider(_: object) -> None:
        raise AssertionError("identical screen must not call the visual provider")

    monkeypatch.setattr(screen_observation_service, "load_screen_observation", fake_load)
    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation", fail_provider)

    result = await screen_observation_service._analyze_continuous_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        record_id=10,
        observation_id=current_image.observation_id,
        analysis_token="claim-token",
        current=current_image,  # type: ignore[arg-type]
        reference_record=previous,  # type: ignore[arg-type]
        semantic_anchor_record=previous,  # type: ignore[arg-type]
    )

    assert result.analysis_mode == "reused"
    assert result.change_level == "unchanged"
    assert result.similar_streak == 3
    assert result.semantic_reuse_count == 1
    assert result.provider_reference_observation_id is None
    assert result.should_comment is False
    assert result.analysis.suggested_topic is None
    assert db.commit_count == 0


@pytest.mark.asyncio
async def test_deleted_black_reference_does_not_suppress_white_screen_on_dhash_collision(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(events=[])
    previous_image = _observation_with_color("3" * 32, (0, 0, 0))
    current_image = _observation_with_color("4" * 32, (255, 255, 255))
    previous = _successful_reference(previous_image)
    fallback_calls = 0

    def missing_reference(**_: object) -> None:
        raise NotFoundError("missing", code="SCREEN_OBSERVATION_NOT_FOUND")

    async def fake_renew(_: object, **__: object) -> bool:
        return True

    async def fake_fallback(*args: object) -> SimpleNamespace:
        nonlocal fallback_calls
        fallback_calls += 1
        assert args[0] == previous.summary
        assert args[1] == previous.activity
        assert args[2] is current_image
        return _change_analysis()

    monkeypatch.setattr(screen_observation_service, "load_screen_observation", missing_reference)
    monkeypatch.setattr(
        screen_observation_service,
        "get_owned_character",
        _allow_provider_character_lock,
    )
    monkeypatch.setattr(screen_observation_service, "renew_screen_observation_analysis_claim", fake_renew)
    monkeypatch.setattr(
        screen_observation_service,
        "analyze_screen_observation_change_from_summary",
        fake_fallback,
    )

    result = await screen_observation_service._analyze_continuous_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        record_id=10,
        observation_id=current_image.observation_id,
        analysis_token="claim-token",
        current=current_image,  # type: ignore[arg-type]
        reference_record=previous,  # type: ignore[arg-type]
        semantic_anchor_record=None,
    )

    assert result.hash_similarity == 1.0
    assert result.changed_pixel_ratio is None
    assert result.analysis_mode == "semantic_fallback"
    assert result.comparison_anchor_observation_id is None
    assert result.provider_reference_observation_id == previous.observation_id
    assert result.change_level == "major"
    assert result.should_comment is True
    assert fallback_calls == 1


@pytest.mark.asyncio
async def test_corrupt_reference_is_never_sent_to_dual_provider(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(events=[])
    previous_image = _observation_with_color("7" * 32, (0, 0, 0))
    current_image = _observation_with_color("8" * 32, (255, 255, 255))
    previous = _successful_reference(previous_image)
    previous_image.content = b"\x89PNG\r\n\x1a\ncorrupt"
    previous_image.size = len(previous_image.content)
    fallback_calls = 0

    def fake_load(**_: object) -> SimpleNamespace:
        return previous_image

    async def fake_renew(_: object, **__: object) -> bool:
        return True

    async def fail_dual(*_: object) -> None:
        raise AssertionError("a reference that failed decoding must never be sent")

    async def fake_fallback(*args: object) -> SimpleNamespace:
        nonlocal fallback_calls
        fallback_calls += 1
        assert args[0] == previous.summary
        assert args[1] == previous.activity
        assert args[2] is current_image
        return _change_analysis()

    monkeypatch.setattr(screen_observation_service, "load_screen_observation", fake_load)
    monkeypatch.setattr(
        screen_observation_service,
        "get_owned_character",
        _allow_provider_character_lock,
    )
    monkeypatch.setattr(
        screen_observation_service,
        "renew_screen_observation_analysis_claim",
        fake_renew,
    )
    monkeypatch.setattr(
        screen_observation_service,
        "analyze_screen_observation_change",
        fail_dual,
    )
    monkeypatch.setattr(
        screen_observation_service,
        "analyze_screen_observation_change_from_summary",
        fake_fallback,
    )

    result = await screen_observation_service._analyze_continuous_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        record_id=10,
        observation_id=current_image.observation_id,
        analysis_token="claim-token",
        current=current_image,  # type: ignore[arg-type]
        reference_record=previous,  # type: ignore[arg-type]
        semantic_anchor_record=previous,  # type: ignore[arg-type]
    )

    assert result.analysis_mode == "semantic_fallback"
    assert result.provider_reference_observation_id == previous.observation_id
    assert fallback_calls == 1


@pytest.mark.asyncio
async def test_deleted_direct_reference_uses_retained_semantic_anchor_for_dual_analysis(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(events=[])
    anchor_image = _observation_with_color("d" * 32, (0, 0, 0))
    previous_image = _observation_with_color("e" * 32, (40, 40, 40))
    current_image = _observation_with_color("f" * 32, (255, 255, 255))
    anchor = _successful_reference(anchor_image)
    previous = _successful_reference(previous_image, anchor_id=anchor.observation_id)
    dual_references: list[str] = []

    def fake_load(**kwargs: object) -> SimpleNamespace:
        observation_id = kwargs["observation_id"]
        if observation_id == previous.observation_id:
            raise NotFoundError("missing", code="SCREEN_OBSERVATION_NOT_FOUND")
        assert observation_id == anchor.observation_id
        return anchor_image

    async def fake_renew(_: object, **__: object) -> bool:
        return True

    async def fake_dual(reference: SimpleNamespace, current: SimpleNamespace) -> SimpleNamespace:
        dual_references.append(reference.observation_id)
        assert current is current_image
        return _change_analysis()

    async def fail_fallback(*_: object) -> None:
        raise AssertionError("a retained semantic anchor must be sent instead of summary fallback")

    monkeypatch.setattr(screen_observation_service, "load_screen_observation", fake_load)
    monkeypatch.setattr(
        screen_observation_service,
        "get_owned_character",
        _allow_provider_character_lock,
    )
    monkeypatch.setattr(screen_observation_service, "renew_screen_observation_analysis_claim", fake_renew)
    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation_change", fake_dual)
    monkeypatch.setattr(
        screen_observation_service,
        "analyze_screen_observation_change_from_summary",
        fail_fallback,
    )

    result = await screen_observation_service._analyze_continuous_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        record_id=10,
        observation_id=current_image.observation_id,
        analysis_token="claim-token",
        current=current_image,  # type: ignore[arg-type]
        reference_record=previous,  # type: ignore[arg-type]
        semantic_anchor_record=anchor,  # type: ignore[arg-type]
    )

    assert result.analysis_mode == "dual"
    assert result.comparison_anchor_observation_id == anchor.observation_id
    assert result.provider_reference_observation_id == anchor.observation_id
    assert result.semantic_anchor_observation_id == current_image.observation_id
    assert result.anchor_changed_pixel_ratio == 1.0
    assert dual_references == [anchor.observation_id]


@pytest.mark.asyncio
async def test_deleted_exact_reference_can_still_reuse_without_dhash_guess(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(events=[])
    previous_image = _observation_with_color("5" * 32, (15, 25, 35))
    current_image = _observation_with_color("6" * 32, (15, 25, 35))
    previous = _successful_reference(previous_image)

    def missing_reference(**_: object) -> None:
        raise NotFoundError("missing", code="SCREEN_OBSERVATION_NOT_FOUND")

    monkeypatch.setattr(screen_observation_service, "load_screen_observation", missing_reference)

    result = await screen_observation_service._analyze_continuous_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        record_id=10,
        observation_id=current_image.observation_id,
        analysis_token="claim-token",
        current=current_image,  # type: ignore[arg-type]
        reference_record=previous,  # type: ignore[arg-type]
        semantic_anchor_record=previous,  # type: ignore[arg-type]
    )

    assert result.analysis_mode == "reused"
    assert result.change_level == "unchanged"
    assert result.changed_pixel_ratio is None
    assert result.provider_reference_observation_id is None
    assert result.should_comment is False


@pytest.mark.asyncio
async def test_direct_major_uses_available_predecessor_when_distinct_anchor_is_deleted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(events=[])
    anchor_image = _observation_with_color("a" * 32, (0, 0, 0))
    previous_image = _observation_with_color("b" * 32, (20, 20, 20))
    current_image = _observation_with_color("c" * 32, (255, 255, 255))
    anchor = _successful_reference(anchor_image)
    previous = _successful_reference(previous_image, anchor_id=anchor.observation_id)
    dual_references: list[str] = []

    def fake_load(**kwargs: object) -> SimpleNamespace:
        if kwargs["observation_id"] == anchor.observation_id:
            raise NotFoundError("missing", code="SCREEN_OBSERVATION_NOT_FOUND")
        assert kwargs["observation_id"] == previous.observation_id
        return previous_image

    async def fake_renew(_: object, **__: object) -> bool:
        return True

    async def fake_dual(reference: SimpleNamespace, _: SimpleNamespace) -> SimpleNamespace:
        dual_references.append(reference.observation_id)
        return _change_analysis()

    async def fail_fallback(*_: object) -> None:
        raise AssertionError("an available direct predecessor must not degrade to summary fallback")

    monkeypatch.setattr(screen_observation_service, "load_screen_observation", fake_load)
    monkeypatch.setattr(
        screen_observation_service,
        "get_owned_character",
        _allow_provider_character_lock,
    )
    monkeypatch.setattr(screen_observation_service, "renew_screen_observation_analysis_claim", fake_renew)
    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation_change", fake_dual)
    monkeypatch.setattr(
        screen_observation_service,
        "analyze_screen_observation_change_from_summary",
        fail_fallback,
    )

    result = await screen_observation_service._analyze_continuous_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        record_id=10,
        observation_id=current_image.observation_id,
        analysis_token="claim-token",
        current=current_image,  # type: ignore[arg-type]
        reference_record=previous,  # type: ignore[arg-type]
        semantic_anchor_record=anchor,  # type: ignore[arg-type]
    )

    assert result.analysis_mode == "dual"
    assert result.comparison_anchor_observation_id == anchor.observation_id
    assert result.provider_reference_observation_id == previous.observation_id
    assert result.anchor_changed_pixel_ratio is None
    assert dual_references == [previous.observation_id]


@pytest.mark.asyncio
async def test_direct_major_records_distinct_metric_and_provider_references(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(events=[])
    anchor_image = _observation_with_color("d" * 32, (0, 0, 0))
    previous_image = _observation_with_color("e" * 32, (255, 255, 255))
    current_image = _observation_with_color("f" * 32, (0, 0, 0))
    anchor = _successful_reference(anchor_image)
    previous = _successful_reference(previous_image, anchor_id=anchor.observation_id)
    dual_references: list[str] = []

    def fake_load(**kwargs: object) -> SimpleNamespace:
        return {
            previous.observation_id: previous_image,
            anchor.observation_id: anchor_image,
        }[kwargs["observation_id"]]  # type: ignore[index]

    async def fake_renew(_: object, **__: object) -> bool:
        return True

    async def fake_dual(reference: SimpleNamespace, _: SimpleNamespace) -> SimpleNamespace:
        dual_references.append(reference.observation_id)
        return _change_analysis()

    monkeypatch.setattr(screen_observation_service, "load_screen_observation", fake_load)
    monkeypatch.setattr(
        screen_observation_service,
        "get_owned_character",
        _allow_provider_character_lock,
    )
    monkeypatch.setattr(screen_observation_service, "renew_screen_observation_analysis_claim", fake_renew)
    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation_change", fake_dual)

    result = await screen_observation_service._analyze_continuous_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        record_id=10,
        observation_id=current_image.observation_id,
        analysis_token="claim-token",
        current=current_image,  # type: ignore[arg-type]
        reference_record=previous,  # type: ignore[arg-type]
        semantic_anchor_record=anchor,  # type: ignore[arg-type]
    )

    assert result.changed_pixel_ratio == 1.0
    assert result.anchor_changed_pixel_ratio == 0.0
    assert result.comparison_anchor_observation_id == anchor.observation_id
    assert result.provider_reference_observation_id == previous.observation_id
    assert result.semantic_anchor_observation_id == current_image.observation_id
    assert dual_references == [previous.observation_id]


@pytest.mark.asyncio
async def test_gradual_local_changes_compare_against_anchor_and_call_dual_provider(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(events=[])
    anchor_image = _observation_with_color("7" * 32, (0, 0, 0))
    previous_image = _observation_with_color("8" * 32, (100, 100, 100))
    current_image = _observation_with_color("9" * 32, (110, 110, 110))
    anchor = _successful_reference(anchor_image)
    previous = _successful_reference(previous_image, anchor_id=anchor.observation_id, reuse_count=2)
    dual_reference_ids: list[str] = []

    def fake_load(**kwargs: object) -> SimpleNamespace:
        observation_id = kwargs["observation_id"]
        return {
            previous.observation_id: previous_image,
            anchor.observation_id: anchor_image,
        }[observation_id]  # type: ignore[index]

    async def fake_renew(_: object, **__: object) -> bool:
        return True

    async def fake_dual(reference: SimpleNamespace, current: SimpleNamespace) -> SimpleNamespace:
        dual_reference_ids.append(reference.observation_id)
        assert current is current_image
        return _change_analysis()

    monkeypatch.setattr(screen_observation_service, "load_screen_observation", fake_load)
    monkeypatch.setattr(
        screen_observation_service,
        "get_owned_character",
        _allow_provider_character_lock,
    )
    monkeypatch.setattr(screen_observation_service, "renew_screen_observation_analysis_claim", fake_renew)
    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation_change", fake_dual)

    result = await screen_observation_service._analyze_continuous_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        record_id=10,
        observation_id=current_image.observation_id,
        analysis_token="claim-token",
        current=current_image,  # type: ignore[arg-type]
        reference_record=previous,  # type: ignore[arg-type]
        semantic_anchor_record=anchor,  # type: ignore[arg-type]
    )

    assert result.anchor_changed_pixel_ratio == 1.0
    assert result.analysis_mode == "dual"
    assert result.comparison_anchor_observation_id == anchor.observation_id
    assert result.provider_reference_observation_id == anchor.observation_id
    assert result.semantic_anchor_observation_id == current_image.observation_id
    assert result.should_comment is True
    assert dual_reference_ids == [anchor.observation_id]


@pytest.mark.asyncio
async def test_direct_major_change_uses_distinct_semantic_anchor_when_drift_is_major(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(events=[])
    anchor_image = _observation_with_color("0" * 32, (0, 0, 0))
    previous_image = _observation_with_color("1" * 32, (80, 80, 80))
    current_image = _observation_with_color("2" * 32, (255, 255, 255))
    anchor = _successful_reference(anchor_image)
    previous = _successful_reference(
        previous_image,
        anchor_id=anchor.observation_id,
        reuse_count=2,
    )
    dual_references: list[str] = []

    def fake_load(**kwargs: object) -> SimpleNamespace:
        return {
            previous.observation_id: previous_image,
            anchor.observation_id: anchor_image,
        }[kwargs["observation_id"]]  # type: ignore[index]

    async def fake_renew(_: object, **__: object) -> bool:
        return True

    async def fake_dual(reference: SimpleNamespace, _: SimpleNamespace) -> SimpleNamespace:
        dual_references.append(reference.observation_id)
        return _change_analysis(level="minor")

    monkeypatch.setattr(screen_observation_service, "load_screen_observation", fake_load)
    monkeypatch.setattr(
        screen_observation_service,
        "get_owned_character",
        _allow_provider_character_lock,
    )
    monkeypatch.setattr(screen_observation_service, "renew_screen_observation_analysis_claim", fake_renew)
    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation_change", fake_dual)

    result = await screen_observation_service._analyze_continuous_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        record_id=10,
        observation_id=current_image.observation_id,
        analysis_token="claim-token",
        current=current_image,  # type: ignore[arg-type]
        reference_record=previous,  # type: ignore[arg-type]
        semantic_anchor_record=anchor,  # type: ignore[arg-type]
    )

    assert result.change_level == "minor"
    assert result.semantic_anchor_observation_id == current_image.observation_id
    assert result.comparison_anchor_observation_id == anchor.observation_id
    assert result.provider_reference_observation_id == anchor.observation_id
    assert result.anchor_changed_pixel_ratio == 1.0
    assert dual_references == [anchor.observation_id]


@pytest.mark.asyncio
async def test_reuse_limit_refreshes_semantics_and_respects_provider_comment_gate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(events=[])
    anchor_image = _observation_with_color("a" * 32, (20, 40, 60))
    previous_image = _observation_with_color("b" * 32, (20, 40, 60))
    current_image = _observation_with_color("c" * 32, (20, 40, 60))
    anchor = _successful_reference(anchor_image)
    previous = _successful_reference(
        previous_image,
        anchor_id=anchor.observation_id,
        reuse_count=screen_observation_service.SCREEN_OBSERVATION_MAX_SEMANTIC_REUSE_COUNT - 1,
    )

    def fake_load(**kwargs: object) -> SimpleNamespace:
        return {
            previous.observation_id: previous_image,
            anchor.observation_id: anchor_image,
        }[kwargs["observation_id"]]  # type: ignore[index]

    async def fake_renew(_: object, **__: object) -> bool:
        return True

    async def fake_dual(_: object, __: object) -> SimpleNamespace:
        return _change_analysis(level="major")

    monkeypatch.setattr(screen_observation_service, "load_screen_observation", fake_load)
    monkeypatch.setattr(
        screen_observation_service,
        "get_owned_character",
        _allow_provider_character_lock,
    )
    monkeypatch.setattr(screen_observation_service, "renew_screen_observation_analysis_claim", fake_renew)
    monkeypatch.setattr(screen_observation_service, "analyze_screen_observation_change", fake_dual)

    result = await screen_observation_service._analyze_continuous_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        record_id=10,
        observation_id=current_image.observation_id,
        analysis_token="claim-token",
        current=current_image,  # type: ignore[arg-type]
        reference_record=previous,  # type: ignore[arg-type]
        semantic_anchor_record=anchor,  # type: ignore[arg-type]
    )

    assert result.analysis_mode == "semantic_refresh"
    assert result.semantic_reuse_count == 0
    assert result.semantic_anchor_observation_id == current_image.observation_id
    assert result.provider_reference_observation_id == anchor.observation_id
    assert result.should_comment is True


@pytest.mark.asyncio
async def test_cancel_uploaded_observation_locks_character_and_commits(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    record = SimpleNamespace(
        observation_id=OBSERVATION_ID,
        character_id=3,
        status="superseded",
    )

    async def fake_get_owned_character(**kwargs: object) -> None:
        assert kwargs["for_update"] is True
        events.append("owned")

    async def fake_cancel(_: object, **__: object) -> SimpleNamespace:
        events.append("cancel")
        return record

    monkeypatch.setattr(screen_observation_service, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(screen_observation_service, "cancel_screen_observation_analysis", fake_cancel)

    result = await screen_observation_service.cancel_uploaded_screen_observation(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        observation_id=OBSERVATION_ID,
    )

    assert result.status == "superseded"
    assert events == ["owned", "cancel", "commit"]


@pytest.mark.asyncio
async def test_debug_image_deletion_holds_character_lock_through_file_delete(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    record = SimpleNamespace(character_id=3, observation_id=OBSERVATION_ID)

    async def fake_get(_: object, **__: object) -> SimpleNamespace:
        events.append("get")
        return record

    async def fake_owned(**kwargs: object) -> None:
        assert kwargs["for_update"] is True
        events.append("owned")

    async def fake_prepare(_: object, **__: object) -> SimpleNamespace:
        events.append("prepare")
        return record

    def fake_delete(**_: object) -> bool:
        events.append("delete")
        return True

    monkeypatch.setattr(screen_observation_service, "get_screen_observation_analysis", fake_get)
    monkeypatch.setattr(screen_observation_service, "get_owned_character", fake_owned)
    monkeypatch.setattr(
        screen_observation_service,
        "prepare_screen_observation_image_deletion",
        fake_prepare,
    )
    monkeypatch.setattr(screen_observation_service, "delete_screen_observation_image", fake_delete)

    result = await screen_observation_service.delete_screen_observation_image_for_user(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        observation_id=OBSERVATION_ID,
    )

    assert result == (OBSERVATION_ID, True)
    assert events == ["get", "owned", "prepare", "delete", "commit"]


@pytest.mark.asyncio
async def test_character_privacy_cleanup_cancels_and_deletes_uploaded_image(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[str] = []
    db = FakeDb(events=events)
    records = [SimpleNamespace(id=1, observation_id="uploaded-image", status="uploaded")]

    async def fake_owned(**_: object) -> None:
        events.append("owned")

    async def fake_list(_: object, **__: object) -> list[SimpleNamespace]:
        events.append("list")
        return records

    async def fake_cancel(_: object, **__: object) -> SimpleNamespace:
        events.append("cancel:uploaded-image")
        return SimpleNamespace(observation_id="uploaded-image", status="superseded")

    async def fake_delete(**kwargs: object) -> tuple[str, bool]:
        observation_id = str(kwargs["observation_id"])
        events.append(f"delete:{observation_id}")
        return observation_id, True

    monkeypatch.setattr(screen_observation_service, "get_owned_character", fake_owned)
    monkeypatch.setattr(screen_observation_service, "list_screen_observation_analyses", fake_list)
    monkeypatch.setattr(screen_observation_service, "cancel_screen_observation_analysis", fake_cancel)
    monkeypatch.setattr(
        screen_observation_service,
        "delete_screen_observation_image_for_user",
        fake_delete,
    )

    result = await screen_observation_service.delete_character_screen_observation_images(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
    )

    assert result == ScreenObservationPrivacyCleanupResponse(
        character_id=3,
        deleted_images=1,
    )
    assert events == [
        "owned",
        "rollback",
        "list",
        "owned",
        "cancel:uploaded-image",
        "commit",
        "delete:uploaded-image",
        "rollback",
    ]


@pytest.mark.asyncio
async def test_screen_observation_routes_only_delegate_and_serialize(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict[str, object]] = []

    async def fake_upload(**kwargs: object) -> ScreenObservationResponse:
        calls.append(kwargs)
        return ScreenObservationResponse(
            observation_id=OBSERVATION_ID,
            character_id=3,
            conversation_id=41,
            content_type="image/png",
            size=128,
            captured_at=CAPTURED_AT,
        )

    async def fake_analyze(**kwargs: object) -> ScreenObservationAnalysisResponse:
        calls.append(kwargs)
        return ScreenObservationAnalysisResponse(
            observation_id=OBSERVATION_ID,
            character_id=3,
            conversation_id=41,
            model="qwen-vl-test",
            summary="coding",
            activity="coding",
            confidence=91,
            suggested_topic="Ask about the current task",
            should_comment=True,
        )

    async def fake_cancel(**kwargs: object) -> ScreenObservationCancelResponse:
        calls.append(kwargs)
        return ScreenObservationCancelResponse(
            observation_id=OBSERVATION_ID,
            character_id=3,
        )

    monkeypatch.setattr(
        screen_observations.screen_observation_service,
        "upload_screen_observation",
        fake_upload,
    )
    monkeypatch.setattr(
        screen_observations.screen_observation_service,
        "analyze_uploaded_screen_observation",
        fake_analyze,
    )
    monkeypatch.setattr(
        screen_observations.screen_observation_service,
        "cancel_uploaded_screen_observation",
        fake_cancel,
    )
    db = FakeDb(events=[])
    current_user = SimpleNamespace(id=7)

    upload_response = await screen_observations.upload_screen_observation(
        character_id=3,
        request=_request(),  # type: ignore[arg-type]
        file=object(),  # type: ignore[arg-type]
        capture_session_id=None,
        current_user=current_user,  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )
    analyze_response = await screen_observations.analyze_uploaded_screen_observation(
        character_id=3,
        observation_id=OBSERVATION_ID,
        request=_request(),  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )
    cancel_response = await screen_observations.cancel_uploaded_screen_observation(
        character_id=3,
        observation_id=OBSERVATION_ID,
        current_user=current_user,  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )

    assert calls[0]["user_id"] == 7
    assert calls[0]["trace_id"] == "trace-screen"
    assert calls[1] == {
        "db": db,
        "user_id": 7,
        "character_id": 3,
        "observation_id": OBSERVATION_ID,
        "trace_id": "trace-screen",
    }
    assert calls[2] == {
        "db": db,
        "user_id": 7,
        "character_id": 3,
        "observation_id": OBSERVATION_ID,
    }
    assert upload_response["data"]["status"] == "uploaded"  # type: ignore[index]
    assert analyze_response["data"]["status"] == "analyzed"  # type: ignore[index]
    assert cancel_response["data"]["status"] == "superseded"  # type: ignore[index]


def test_screen_observation_trace_id_is_trimmed_truncated_and_required() -> None:
    assert screen_observations._request_trace_id(_request(f"  {'x' * 80}  ")) == "x" * 64  # type: ignore[arg-type]

    for invalid in (None, "   ", 123):
        with pytest.raises(AppError) as exc_info:
            screen_observations._request_trace_id(_request(invalid))  # type: ignore[arg-type]
        assert exc_info.value.code == "REQUEST_TRACE_ID_MISSING"
        assert exc_info.value.status_code == 500
