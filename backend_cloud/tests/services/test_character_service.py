from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.core.errors import NotFoundError
from app.services import character_service as character_service_module
from app.schemas.character_model import CharacterCreateRequest, CharacterUpdateRequest
from app.services.character_service import create_character, delete_character, update_character


class FakeDb:
    def __init__(self, *, fail_commit: bool = False) -> None:
        self.commit_count = 0
        self.rollback_count = 0
        self.fail_commit = fail_commit

    async def commit(self) -> None:
        self.commit_count += 1
        if self.fail_commit:
            raise RuntimeError("commit failed")

    async def rollback(self) -> None:
        self.rollback_count += 1


@pytest.mark.asyncio
async def test_create_character_commits_and_reloads_owned_character(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    current_user = SimpleNamespace(id=1)
    payload = CharacterCreateRequest(name="助手")
    created_character = SimpleNamespace(id=10)
    reloaded_character = SimpleNamespace(id=10, name="助手", profile=SimpleNamespace(id=20))

    async def fake_create_character_entity(**kwargs: object) -> object:
        assert kwargs["db"] is db
        assert kwargs["user_id"] == current_user.id
        assert kwargs["payload"] is payload
        return created_character

    async def fake_get_owned_character(**kwargs: object) -> object:
        assert kwargs["db"] is db
        assert kwargs["user_id"] == current_user.id
        assert kwargs["character_id"] == created_character.id
        return reloaded_character

    monkeypatch.setattr(character_service_module, "create_character_entity", fake_create_character_entity)
    monkeypatch.setattr(character_service_module, "get_owned_character", fake_get_owned_character)

    result = await create_character(
        db=db,  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
        payload=payload,
    )

    assert db.commit_count == 1
    assert result.character is reloaded_character


@pytest.mark.asyncio
async def test_update_character_updates_fields_profile_and_reloads(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    current_user = SimpleNamespace(id=1)
    payload = CharacterUpdateRequest(
        name="新助手",
        profile={"personality_traits": "稳定"},
    )
    existing_character = SimpleNamespace(id=10, name="旧助手", profile=SimpleNamespace(id=20))
    reloaded_character = SimpleNamespace(id=10, name="新助手", profile=SimpleNamespace(id=20))
    get_calls: list[int] = []
    updated_fields: list[object] = []
    upserted_payloads: list[object] = []

    async def fake_get_owned_character(**kwargs: object) -> object:
        assert kwargs["db"] is db
        assert kwargs["user_id"] == current_user.id
        assert kwargs["character_id"] == 10
        get_calls.append(int(kwargs["character_id"]))
        return existing_character if len(get_calls) == 1 else reloaded_character

    def fake_update_character_fields(**kwargs: object) -> None:
        assert kwargs["character"] is existing_character
        assert kwargs["payload"] is payload
        updated_fields.append(kwargs["character"])

    async def fake_upsert_profile(**kwargs: object) -> object:
        assert kwargs["db"] is db
        assert kwargs["character_id"] == existing_character.id
        assert kwargs["payload"] is payload.profile
        upserted_payloads.append(kwargs["payload"])
        return existing_character.profile

    monkeypatch.setattr(character_service_module, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(character_service_module, "update_character_fields", fake_update_character_fields)
    monkeypatch.setattr(character_service_module, "upsert_profile", fake_upsert_profile)

    result = await update_character(
        db=db,  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
        character_id=10,
        payload=payload,
    )

    assert db.commit_count == 1
    assert len(get_calls) == 2
    assert updated_fields == [existing_character]
    assert upserted_payloads == [payload.profile]
    assert result.character is reloaded_character


@pytest.mark.asyncio
async def test_delete_character_deletes_owned_character_and_commits(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    current_user = SimpleNamespace(id=1)
    deleted_urls: list[str | None] = []
    delete_target = SimpleNamespace(character_id=10, avatar_url="/uploads/avatars/characters/10/old.png")

    async def fake_get_owned_character_delete_target(**kwargs: object) -> object:
        assert kwargs["db"] is db
        assert kwargs["user_id"] == current_user.id
        assert kwargs["character_id"] == 10
        return delete_target

    async def fake_delete_character_entity(**kwargs: object) -> None:
        assert kwargs["db"] is db
        assert kwargs["user_id"] == current_user.id
        assert kwargs["character_id"] == 10

    def fake_delete_local_avatar(avatar_url: str | None) -> bool:
        deleted_urls.append(avatar_url)
        return True

    monkeypatch.setattr(character_service_module, "get_owned_character_delete_target", fake_get_owned_character_delete_target)
    monkeypatch.setattr(character_service_module, "delete_character_entity", fake_delete_character_entity)
    monkeypatch.setattr(character_service_module, "delete_local_avatar", fake_delete_local_avatar)

    result = await delete_character(
        db=db,  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
        character_id=10,
    )

    assert db.commit_count == 1
    assert db.rollback_count == 0
    assert result.character_id == 10
    assert deleted_urls == [delete_target.avatar_url]


@pytest.mark.asyncio
async def test_delete_character_does_not_commit_when_character_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    current_user = SimpleNamespace(id=1)

    async def fake_get_owned_character_delete_target(**_: object) -> object:
        raise NotFoundError("角色不存在", code="CHARACTER_NOT_FOUND")

    monkeypatch.setattr(character_service_module, "get_owned_character_delete_target", fake_get_owned_character_delete_target)

    with pytest.raises(NotFoundError):
        await delete_character(
            db=db,  # type: ignore[arg-type]
            current_user=current_user,  # type: ignore[arg-type]
            character_id=404,
        )

    assert db.commit_count == 0
    assert db.rollback_count == 0


@pytest.mark.asyncio
async def test_delete_character_rolls_back_and_keeps_avatar_when_commit_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(fail_commit=True)
    current_user = SimpleNamespace(id=1)
    deleted_urls: list[str | None] = []
    delete_target = SimpleNamespace(character_id=10, avatar_url="/uploads/avatars/characters/10/old.png")

    async def fake_get_owned_character_delete_target(**_: object) -> object:
        return delete_target

    async def fake_delete_character_entity(**_: object) -> None:
        return None

    def fake_delete_local_avatar(avatar_url: str | None) -> bool:
        deleted_urls.append(avatar_url)
        return True

    monkeypatch.setattr(character_service_module, "get_owned_character_delete_target", fake_get_owned_character_delete_target)
    monkeypatch.setattr(character_service_module, "delete_character_entity", fake_delete_character_entity)
    monkeypatch.setattr(character_service_module, "delete_local_avatar", fake_delete_local_avatar)

    with pytest.raises(RuntimeError, match="commit failed"):
        await delete_character(
            db=db,  # type: ignore[arg-type]
            current_user=current_user,  # type: ignore[arg-type]
            character_id=10,
        )

    assert deleted_urls == []
