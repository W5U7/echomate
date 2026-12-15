from __future__ import annotations

import pytest

from app.core import storage_paths
from app.core.errors import ValidationError
from app.services import avatar_storage
from app.services.avatar_storage import delete_local_avatar, save_avatar_upload


class FakeUploadFile:
    def __init__(self, content: bytes, content_type: str) -> None:
        self._content = content
        self.content_type = content_type

    async def read(self, size: int = -1) -> bytes:
        return self._content if size < 0 else self._content[:size]


@pytest.mark.asyncio
async def test_save_avatar_upload_stores_image_and_returns_public_url(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)
    monkeypatch.setattr(avatar_storage, "AVATAR_MAX_BYTES", 1024)

    png_content = b"\x89PNG\r\n\x1a\navatar"
    result = await save_avatar_upload(
        file=FakeUploadFile(png_content, "image/png"),  # type: ignore[arg-type]
        owner_type="users",
        owner_id=7,
    )

    assert result.avatar_url.startswith("/uploads/avatars/users/7/")
    assert result.avatar_url.endswith(".png")
    assert result.content_type == "image/png"
    assert result.size == len(png_content)
    assert (tmp_path / result.storage_key).read_bytes() == png_content


@pytest.mark.asyncio
async def test_save_avatar_upload_rejects_invalid_image(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)
    monkeypatch.setattr(avatar_storage, "AVATAR_MAX_BYTES", 1024)

    with pytest.raises(ValidationError) as exc_info:
        await save_avatar_upload(
            file=FakeUploadFile(b"<svg></svg>", "image/svg+xml"),  # type: ignore[arg-type]
            owner_type="users",
            owner_id=7,
        )

    assert exc_info.value.code == "INVALID_AVATAR_TYPE"


@pytest.mark.asyncio
async def test_save_avatar_upload_rejects_oversized_file(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)
    monkeypatch.setattr(avatar_storage, "AVATAR_MAX_BYTES", 8)

    with pytest.raises(ValidationError) as exc_info:
        await save_avatar_upload(
            file=FakeUploadFile(b"\x89PNG\r\n\x1a\noversized", "image/png"),  # type: ignore[arg-type]
            owner_type="characters",
            owner_id=3,
        )

    assert exc_info.value.code == "AVATAR_TOO_LARGE"
    assert "8 bytes" in exc_info.value.message


def test_delete_local_avatar_removes_relative_upload(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)
    avatar_path = tmp_path / "avatars" / "users" / "7" / "old.png"
    avatar_path.parent.mkdir(parents=True)
    avatar_path.write_bytes(b"old")

    deleted = delete_local_avatar("/uploads/avatars/users/7/old.png")

    assert deleted is True
    assert not avatar_path.exists()


def test_delete_local_avatar_ignores_localhost_upload(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)
    avatar_path = tmp_path / "avatars" / "characters" / "3" / "old.webp"
    avatar_path.parent.mkdir(parents=True)
    avatar_path.write_bytes(b"old")

    deleted = delete_local_avatar("http://localhost:8000/uploads/avatars/characters/3/old.webp")

    assert deleted is False
    assert avatar_path.exists()


def test_delete_local_avatar_ignores_external_url(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)

    deleted = delete_local_avatar("https://oss.example.com/uploads/avatars/users/7/old.png")

    assert deleted is False


def test_delete_local_avatar_rejects_path_traversal(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)
    outside_path = tmp_path.parent / "old.png"
    outside_path.write_bytes(b"old")

    deleted = delete_local_avatar("/uploads/avatars/../old.png")

    assert deleted is False
    assert outside_path.exists()
    outside_path.unlink()
