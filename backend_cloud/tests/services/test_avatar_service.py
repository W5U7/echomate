from __future__ import annotations

from types import SimpleNamespace

import pytest

from app.services import avatar_service


class FakeDb:
    def __init__(self, *, fail_commit: bool = False) -> None:
        self.fail_commit = fail_commit
        self.commit_count = 0
        self.rollback_count = 0
        self.refresh_count = 0

    async def commit(self) -> None:
        self.commit_count += 1
        if self.fail_commit:
            raise RuntimeError("commit failed")

    async def rollback(self) -> None:
        self.rollback_count += 1

    async def refresh(self, value: object) -> None:
        self.refresh_count += 1


def make_user(**overrides: object) -> SimpleNamespace:
    values = {
        "id": 7,
        "avatar_url": "/uploads/avatars/users/7/old.png",
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def make_character(**overrides: object) -> SimpleNamespace:
    values = {
        "id": 3,
        "avatar_url": "/uploads/avatars/characters/3/old.png",
    }
    values.update(overrides)
    return SimpleNamespace(**values)


@pytest.mark.asyncio
async def test_set_current_user_avatar_deletes_old_avatar_after_commit(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb()
    user = make_user()
    file = object()
    deleted_urls: list[str | None] = []

    async def fake_save_avatar_upload(*, file: object, owner_type: str, owner_id: int) -> SimpleNamespace:
        assert owner_type == "users"
        assert owner_id == user.id
        return SimpleNamespace(avatar_url="/uploads/avatars/users/7/new.png")

    def fake_delete_local_avatar(avatar_url: str | None) -> bool:
        deleted_urls.append(avatar_url)
        return True

    monkeypatch.setattr(avatar_service, "save_avatar_upload", fake_save_avatar_upload)
    monkeypatch.setattr(avatar_service, "delete_local_avatar", fake_delete_local_avatar)

    updated_user = await avatar_service.set_current_user_avatar(
        db=db,  # type: ignore[arg-type]
        user=user,  # type: ignore[arg-type]
        file=file,  # type: ignore[arg-type]
    )

    assert updated_user is user
    assert user.avatar_url == "/uploads/avatars/users/7/new.png"
    assert db.commit_count == 1
    assert db.rollback_count == 0
    assert db.refresh_count == 1
    assert deleted_urls == ["/uploads/avatars/users/7/old.png"]


@pytest.mark.asyncio
async def test_set_current_user_avatar_deletes_new_avatar_when_commit_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb(fail_commit=True)
    user = make_user()
    file = object()
    deleted_urls: list[str | None] = []

    async def fake_save_avatar_upload(*, file: object, owner_type: str, owner_id: int) -> SimpleNamespace:
        return SimpleNamespace(avatar_url="/uploads/avatars/users/7/new.png")

    def fake_delete_local_avatar(avatar_url: str | None) -> bool:
        deleted_urls.append(avatar_url)
        return True

    monkeypatch.setattr(avatar_service, "save_avatar_upload", fake_save_avatar_upload)
    monkeypatch.setattr(avatar_service, "delete_local_avatar", fake_delete_local_avatar)

    with pytest.raises(RuntimeError, match="commit failed"):
        await avatar_service.set_current_user_avatar(
            db=db,  # type: ignore[arg-type]
            user=user,  # type: ignore[arg-type]
            file=file,  # type: ignore[arg-type]
        )

    assert db.commit_count == 1
    assert db.rollback_count == 1
    assert db.refresh_count == 0
    assert deleted_urls == ["/uploads/avatars/users/7/new.png"]


@pytest.mark.asyncio
async def test_clear_current_user_avatar_deletes_old_avatar_after_commit(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb()
    user = make_user()
    deleted_urls: list[str | None] = []

    def fake_delete_local_avatar(avatar_url: str | None) -> bool:
        deleted_urls.append(avatar_url)
        return True

    monkeypatch.setattr(avatar_service, "delete_local_avatar", fake_delete_local_avatar)

    updated_user = await avatar_service.clear_current_user_avatar(
        db=db,  # type: ignore[arg-type]
        user=user,  # type: ignore[arg-type]
    )

    assert updated_user is user
    assert user.avatar_url is None
    assert db.commit_count == 1
    assert db.rollback_count == 0
    assert db.refresh_count == 1
    assert deleted_urls == ["/uploads/avatars/users/7/old.png"]


@pytest.mark.asyncio
async def test_clear_current_user_avatar_rolls_back_and_keeps_old_avatar_when_commit_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(fail_commit=True)
    user = make_user()
    deleted_urls: list[str | None] = []

    def fake_delete_local_avatar(avatar_url: str | None) -> bool:
        deleted_urls.append(avatar_url)
        return True

    monkeypatch.setattr(avatar_service, "delete_local_avatar", fake_delete_local_avatar)

    with pytest.raises(RuntimeError, match="commit failed"):
        await avatar_service.clear_current_user_avatar(
            db=db,  # type: ignore[arg-type]
            user=user,  # type: ignore[arg-type]
        )

    assert db.commit_count == 1
    assert db.rollback_count == 1
    assert db.refresh_count == 0
    assert deleted_urls == []


@pytest.mark.asyncio
async def test_set_character_avatar_deletes_old_avatar_after_commit(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb()
    existing_character = make_character()
    reloaded_character = make_character(avatar_url="/uploads/avatars/characters/3/new.png")
    file = object()
    deleted_urls: list[str | None] = []
    get_calls: list[int] = []

    async def fake_get_owned_character(**kwargs: object) -> SimpleNamespace:
        assert kwargs["db"] is db
        assert kwargs["user_id"] == 7
        assert kwargs["character_id"] == 3
        get_calls.append(int(kwargs["character_id"]))
        return existing_character if len(get_calls) == 1 else reloaded_character

    async def fake_save_avatar_upload(*, file: object, owner_type: str, owner_id: int) -> SimpleNamespace:
        assert owner_type == "characters"
        assert owner_id == existing_character.id
        return SimpleNamespace(avatar_url="/uploads/avatars/characters/3/new.png")

    def fake_delete_local_avatar(avatar_url: str | None) -> bool:
        deleted_urls.append(avatar_url)
        return True

    monkeypatch.setattr(avatar_service, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(avatar_service, "save_avatar_upload", fake_save_avatar_upload)
    monkeypatch.setattr(avatar_service, "delete_local_avatar", fake_delete_local_avatar)

    updated_character = await avatar_service.set_character_avatar(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
        file=file,  # type: ignore[arg-type]
    )

    assert updated_character is reloaded_character
    assert existing_character.avatar_url == "/uploads/avatars/characters/3/new.png"
    assert db.commit_count == 1
    assert db.rollback_count == 0
    assert get_calls == [3, 3]
    assert deleted_urls == ["/uploads/avatars/characters/3/old.png"]


@pytest.mark.asyncio
async def test_set_character_avatar_deletes_new_avatar_when_commit_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb(fail_commit=True)
    character = make_character()
    file = object()
    deleted_urls: list[str | None] = []

    async def fake_get_owned_character(**_: object) -> SimpleNamespace:
        return character

    async def fake_save_avatar_upload(*, file: object, owner_type: str, owner_id: int) -> SimpleNamespace:
        return SimpleNamespace(avatar_url="/uploads/avatars/characters/3/new.png")

    def fake_delete_local_avatar(avatar_url: str | None) -> bool:
        deleted_urls.append(avatar_url)
        return True

    monkeypatch.setattr(avatar_service, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(avatar_service, "save_avatar_upload", fake_save_avatar_upload)
    monkeypatch.setattr(avatar_service, "delete_local_avatar", fake_delete_local_avatar)

    with pytest.raises(RuntimeError, match="commit failed"):
        await avatar_service.set_character_avatar(
            db=db,  # type: ignore[arg-type]
            user_id=7,
            character_id=3,
            file=file,  # type: ignore[arg-type]
        )

    assert db.commit_count == 1
    assert db.rollback_count == 1
    assert db.refresh_count == 0
    assert deleted_urls == ["/uploads/avatars/characters/3/new.png"]


@pytest.mark.asyncio
async def test_clear_character_avatar_deletes_old_avatar_after_commit(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb()
    existing_character = make_character()
    reloaded_character = make_character(avatar_url=None)
    deleted_urls: list[str | None] = []
    get_calls: list[int] = []

    async def fake_get_owned_character(**kwargs: object) -> SimpleNamespace:
        get_calls.append(int(kwargs["character_id"]))
        return existing_character if len(get_calls) == 1 else reloaded_character

    def fake_delete_local_avatar(avatar_url: str | None) -> bool:
        deleted_urls.append(avatar_url)
        return True

    monkeypatch.setattr(avatar_service, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(avatar_service, "delete_local_avatar", fake_delete_local_avatar)

    updated_character = await avatar_service.clear_character_avatar(
        db=db,  # type: ignore[arg-type]
        user_id=7,
        character_id=3,
    )

    assert updated_character is reloaded_character
    assert existing_character.avatar_url is None
    assert db.commit_count == 1
    assert db.rollback_count == 0
    assert get_calls == [3, 3]
    assert deleted_urls == ["/uploads/avatars/characters/3/old.png"]


@pytest.mark.asyncio
async def test_clear_character_avatar_rolls_back_and_keeps_old_avatar_when_commit_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb(fail_commit=True)
    character = make_character()
    deleted_urls: list[str | None] = []

    async def fake_get_owned_character(**_: object) -> SimpleNamespace:
        return character

    def fake_delete_local_avatar(avatar_url: str | None) -> bool:
        deleted_urls.append(avatar_url)
        return True

    monkeypatch.setattr(avatar_service, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(avatar_service, "delete_local_avatar", fake_delete_local_avatar)

    with pytest.raises(RuntimeError, match="commit failed"):
        await avatar_service.clear_character_avatar(
            db=db,  # type: ignore[arg-type]
            user_id=7,
            character_id=3,
        )

    assert db.commit_count == 1
    assert db.rollback_count == 1
    assert db.refresh_count == 0
    assert deleted_urls == []
