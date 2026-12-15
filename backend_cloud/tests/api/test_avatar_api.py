from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.api.v1 import avatars


NOW = datetime(2026, 7, 11, 12, 0, tzinfo=timezone.utc)


def _user(*, avatar_url: str | None) -> SimpleNamespace:
    return SimpleNamespace(
        id=7,
        account="alice",
        nickname="Alice",
        avatar_url=avatar_url,
        last_login_at=None,
        created_at=NOW,
        updated_at=NOW,
    )


def _character(*, avatar_url: str | None) -> SimpleNamespace:
    return SimpleNamespace(
        id=3,
        user_id=7,
        name="Momo",
        avatar_url=avatar_url,
        short_description=None,
        created_at=NOW,
        updated_at=NOW,
        profile=None,
    )


def _assert_success_envelope(result: dict[str, object], *, avatar_url: str | None) -> None:
    assert result["success"] is True
    assert result["message"] == "success"
    assert result["meta"] == {"trace_id": None}
    assert result["data"]["avatar_url"] == avatar_url  # type: ignore[index]


@pytest.mark.asyncio
async def test_upload_current_user_avatar_delegates_and_wraps_response(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = object()
    file = object()
    current_user = _user(avatar_url="/uploads/avatars/users/7/old.png")
    updated_user = _user(avatar_url="/uploads/avatars/users/7/new.png")

    async def fake_set_current_user_avatar(**kwargs: object) -> SimpleNamespace:
        assert kwargs == {"db": db, "user": current_user, "file": file}
        return updated_user

    monkeypatch.setattr(avatars, "set_current_user_avatar", fake_set_current_user_avatar)

    result = await avatars.upload_current_user_avatar(
        file=file,  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )

    _assert_success_envelope(result, avatar_url=updated_user.avatar_url)
    assert result["data"]["id"] == updated_user.id  # type: ignore[index]


@pytest.mark.asyncio
async def test_delete_current_user_avatar_delegates_and_wraps_response(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = object()
    current_user = _user(avatar_url="/uploads/avatars/users/7/old.png")
    updated_user = _user(avatar_url=None)

    async def fake_clear_current_user_avatar(**kwargs: object) -> SimpleNamespace:
        assert kwargs == {"db": db, "user": current_user}
        return updated_user

    monkeypatch.setattr(avatars, "clear_current_user_avatar", fake_clear_current_user_avatar)

    result = await avatars.delete_current_user_avatar(
        current_user=current_user,  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )

    _assert_success_envelope(result, avatar_url=None)
    assert result["data"]["id"] == updated_user.id  # type: ignore[index]


@pytest.mark.asyncio
async def test_upload_character_avatar_delegates_owner_and_wraps_response(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = object()
    file = object()
    current_user = _user(avatar_url=None)
    updated_character = _character(avatar_url="/uploads/avatars/characters/3/new.png")

    async def fake_set_character_avatar(**kwargs: object) -> SimpleNamespace:
        assert kwargs == {
            "db": db,
            "user_id": current_user.id,
            "character_id": updated_character.id,
            "file": file,
        }
        return updated_character

    monkeypatch.setattr(avatars, "set_character_avatar", fake_set_character_avatar)

    result = await avatars.upload_character_avatar(
        character_id=updated_character.id,
        file=file,  # type: ignore[arg-type]
        current_user=current_user,  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )

    _assert_success_envelope(result, avatar_url=updated_character.avatar_url)
    assert result["data"]["id"] == updated_character.id  # type: ignore[index]


@pytest.mark.asyncio
async def test_delete_character_avatar_delegates_owner_and_wraps_response(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = object()
    current_user = _user(avatar_url=None)
    updated_character = _character(avatar_url=None)

    async def fake_clear_character_avatar(**kwargs: object) -> SimpleNamespace:
        assert kwargs == {
            "db": db,
            "user_id": current_user.id,
            "character_id": updated_character.id,
        }
        return updated_character

    monkeypatch.setattr(avatars, "clear_character_avatar", fake_clear_character_avatar)

    result = await avatars.delete_character_avatar(
        character_id=updated_character.id,
        current_user=current_user,  # type: ignore[arg-type]
        db=db,  # type: ignore[arg-type]
    )

    _assert_success_envelope(result, avatar_url=None)
    assert result["data"]["id"] == updated_character.id  # type: ignore[index]
