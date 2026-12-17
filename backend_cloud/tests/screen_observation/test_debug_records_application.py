from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.core.errors import ConflictError, ValidationError
from app.screen_observation.application import debug_records
from app.screen_observation.application.validation import validate_capture_session_id


CAPTURE_SESSION_ID = "11111111-1111-4111-8111-111111111111"


@pytest.mark.asyncio
async def test_cancel_is_idempotent_after_record_is_superseded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    record = SimpleNamespace(status="superseded")

    async def fake_get(*_: object, **__: object) -> SimpleNamespace:
        return record

    async def fail_cancel(*_: object, **__: object) -> None:
        raise AssertionError("an already superseded record must not be updated again")

    monkeypatch.setattr(debug_records, "_get_owned_screen_observation_debug_record_for_update", fake_get)
    monkeypatch.setattr(debug_records, "_cancel_uploaded_screen_observation_debug_record", fail_cancel)

    result = await debug_records.cancel_screen_observation_analysis(
        object(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        observation_id="observation-1",
    )
    assert result is record


@pytest.mark.asyncio
async def test_image_deletion_is_blocked_by_an_active_session_lease(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target = SimpleNamespace(
        status="success",
        capture_session_id=CAPTURE_SESSION_ID,
    )
    active = SimpleNamespace(observation_id="observation-active")

    async def fake_get(*_: object, **__: object) -> SimpleNamespace:
        return target

    async def fake_active(*_: object, **__: object) -> SimpleNamespace:
        return active

    monkeypatch.setattr(
        debug_records,
        "_get_owned_screen_observation_debug_record_for_update",
        fake_get,
    )
    monkeypatch.setattr(
        debug_records,
        "_get_active_screen_observation_session_analysis",
        fake_active,
    )

    with pytest.raises(ConflictError) as exc_info:
        await debug_records.prepare_screen_observation_image_deletion(
            object(),  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
            observation_id="observation-target",
        )

    assert exc_info.value.code == "SCREEN_OBSERVATION_IMAGE_IN_USE"
    assert exc_info.value.details == {
        "blocking_observation_id": "observation-active",
        "retry_after_seconds": 2,
    }


@pytest.mark.asyncio
async def test_image_deletion_allows_a_completed_record_without_active_lease(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target = SimpleNamespace(
        status="success",
        capture_session_id=CAPTURE_SESSION_ID,
    )

    async def fake_get(*_: object, **__: object) -> SimpleNamespace:
        return target

    async def no_active(*_: object, **__: object) -> None:
        return None

    monkeypatch.setattr(
        debug_records,
        "_get_owned_screen_observation_debug_record_for_update",
        fake_get,
    )
    monkeypatch.setattr(
        debug_records,
        "_get_active_screen_observation_session_analysis",
        no_active,
    )

    result = await debug_records.prepare_screen_observation_image_deletion(
        object(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        observation_id="observation-target",
    )

    assert result is target


@pytest.mark.asyncio
async def test_prior_similar_streak_is_derived_from_a_strict_fixed_reference(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    current = SimpleNamespace(
        id=9,
        user_id=2,
        character_id=3,
        status="success",
        change_level="major",
        capture_session_id=CAPTURE_SESSION_ID,
        reference_observation_id="observation-8",
    )
    reference = SimpleNamespace(similar_streak=6)
    calls: list[dict[str, object]] = []

    async def fake_reference(*_: object, **kwargs: object) -> SimpleNamespace:
        calls.append(kwargs)
        return reference

    monkeypatch.setattr(
        debug_records,
        "_get_screen_observation_reference_record",
        fake_reference,
    )

    result = await debug_records.get_screen_observation_prior_similar_streak(
        object(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        record=current,  # type: ignore[arg-type]
    )

    assert result == 6
    assert calls == [
        {
            "user_id": 2,
            "character_id": 3,
            "capture_session_id": CAPTURE_SESSION_ID,
            "observation_id": "observation-8",
            "before_id": 9,
        }
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("field", "value"),
    (
        ("user_id", 99),
        ("character_id", 99),
        ("status", "failed"),
        ("change_level", "minor"),
        ("capture_session_id", None),
        ("reference_observation_id", None),
    ),
)
async def test_prior_similar_streak_rejects_untrusted_current_record(
    monkeypatch: pytest.MonkeyPatch,
    field: str,
    value: object,
) -> None:
    current = SimpleNamespace(
        id=9,
        user_id=2,
        character_id=3,
        status="success",
        change_level="major",
        capture_session_id=CAPTURE_SESSION_ID,
        reference_observation_id="observation-8",
    )
    setattr(current, field, value)

    async def fail_query(*_: object, **__: object) -> None:
        raise AssertionError("invalid current records must not query a reference")

    monkeypatch.setattr(
        debug_records,
        "_get_screen_observation_reference_record",
        fail_query,
    )

    assert (
        await debug_records.get_screen_observation_prior_similar_streak(
            object(),  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
            record=current,  # type: ignore[arg-type]
        )
        == 0
    )


def test_capture_session_id_is_normalized_to_a_canonical_uuid() -> None:
    assert validate_capture_session_id(" 11111111111141118111111111111111 ") == CAPTURE_SESSION_ID
    assert validate_capture_session_id(None) is None

    with pytest.raises(ValidationError) as exc_info:
        validate_capture_session_id("capture-session-1")
    assert exc_info.value.code == "SCREEN_OBSERVATION_CAPTURE_SESSION_INVALID"
