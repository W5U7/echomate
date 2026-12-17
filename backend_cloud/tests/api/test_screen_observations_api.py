from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.api.v1 import screen_observations
from app.schemas.screen_observation_model import ScreenObservationPrivacyCleanupResponse
from app.services import screen_observation_privacy_service


class FakeDb:
    def __init__(self) -> None:
        self.commit_count = 0
        self.rollback_count = 0

    async def commit(self) -> None:
        self.commit_count += 1

    async def rollback(self) -> None:
        self.rollback_count += 1


@pytest.mark.asyncio
async def test_delete_character_screen_observation_images_route_delegates_to_privacy_service(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict[str, object]] = []

    async def fake_cleanup(**kwargs: object) -> ScreenObservationPrivacyCleanupResponse:
        calls.append(kwargs)
        return ScreenObservationPrivacyCleanupResponse(character_id=3, deleted_images=2)

    monkeypatch.setattr(
        screen_observations.screen_observation_privacy_service,
        "delete_character_screen_observation_images",
        fake_cleanup,
    )
    db = FakeDb()

    response = await screen_observations.delete_character_screen_observation_images(
        character_id=3,
        current_user=SimpleNamespace(id=7),  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )

    assert calls == [{"db": db, "user_id": 7, "character_id": 3}]
    assert response["data"] == {"character_id": 3, "deleted_images": 2}


@pytest.mark.asyncio
async def test_privacy_service_deletes_user_observation_image_with_character_lock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    events: list[str] = []

    async def fake_get_record(_db: object, *, user_id: int, observation_id: str) -> SimpleNamespace:
        events.append(f"get:{user_id}:{observation_id}")
        return SimpleNamespace(character_id=3, observation_id=observation_id)

    async def fake_get_owned(**kwargs: object) -> SimpleNamespace:
        assert kwargs["for_update"] is True
        events.append("lock")
        return SimpleNamespace(id=3)

    async def fake_prepare(_db: object, **_kwargs: object) -> SimpleNamespace:
        events.append("prepare")
        return SimpleNamespace(observation_id="obs-1", character_id=3)

    def fake_delete_file(*, user_id: int, character_id: int, observation_id: str) -> bool:
        events.append(f"delete:{user_id}:{character_id}:{observation_id}")
        return True

    monkeypatch.setattr(
        screen_observation_privacy_service,
        "get_screen_observation_analysis",
        fake_get_record,
    )
    monkeypatch.setattr(
        screen_observation_privacy_service,
        "get_owned_character",
        fake_get_owned,
    )
    monkeypatch.setattr(
        screen_observation_privacy_service,
        "prepare_screen_observation_image_deletion",
        fake_prepare,
    )
    monkeypatch.setattr(
        screen_observation_privacy_service,
        "delete_screen_observation_image",
        fake_delete_file,
    )

    observation_id, deleted = await screen_observation_privacy_service.delete_screen_observation_image_for_user(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        observation_id="obs-1",
    )

    assert (observation_id, deleted) == ("obs-1", True)
    assert events == ["get:7:obs-1", "lock", "prepare", "delete:7:3:obs-1"]
    assert db.commit_count == 1
