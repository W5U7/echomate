from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.services import character_service as character_service_module
from app.services.character_service import delete_character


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
