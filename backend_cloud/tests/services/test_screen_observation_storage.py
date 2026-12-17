from __future__ import annotations

import json
from datetime import datetime, timezone
from io import BytesIO
from uuid import uuid4

import pytest
from PIL import Image

from app.core import storage_paths
from app.core.errors import NotFoundError, ValidationError
from app.screen_observation.infrastructure import storage as storage_infrastructure
from app.screen_observation.public import (
    delete_screen_observation_image,
    load_screen_observation,
    resolve_screen_observation_image_state,
    validate_screen_observation_bytes,
)


class FakeUploadFile:
    def __init__(self, content: bytes, content_type: str) -> None:
        self._content = content
        self.content_type = content_type

    async def read(self, size: int = -1) -> bytes:
        return self._content if size < 0 else self._content[:size]


def _png_bytes(*, width: int = 16, height: int = 9) -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (width, height), (20, 40, 60)).save(buffer, format="PNG")
    return buffer.getvalue()


def _store_legacy_fixture(
    *,
    user_id: int = 7,
    character_id: int = 3,
    content: bytes | None = None,
    captured_at: datetime | None = None,
) -> storage_infrastructure.StoredScreenObservation:
    payload = _png_bytes() if content is None else content
    now = datetime(2026, 6, 28, 12, 30, tzinfo=timezone.utc) if captured_at is None else captured_at
    return storage_infrastructure.FileSystemScreenObservationStorage().store(
        observation_id=uuid4().hex,
        user_id=user_id,
        character_id=character_id,
        content=payload,
        extension=".png",
        content_type="image/png",
        width=16,
        height=9,
        source_name="Screen 1",
        captured_at=now,
        stored_at=now,
    )


def test_filesystem_storage_stores_and_loads_legacy_image_and_metadata(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)
    private_root = tmp_path / "private-screen-observations"
    monkeypatch.setattr(storage_paths, "SCREEN_OBSERVATION_ROOT", private_root)

    captured_at = datetime(2026, 6, 28, 12, 30, tzinfo=timezone.utc)
    png_content = _png_bytes()
    result = _store_legacy_fixture(content=png_content, captured_at=captured_at)

    assert result.file_url == f"/api/debug/screen-observations/{result.observation_id}/image"
    assert result.content_type == "image/png"
    assert result.size == len(png_content)
    assert result.width == 16
    assert result.height == 9
    assert result.source_name == "Screen 1"
    stored_path = private_root / result.storage_key
    assert stored_path.read_bytes() == png_content

    metadata = json.loads(stored_path.with_suffix(".json").read_text(encoding="utf-8"))
    assert metadata["observation_id"] == result.observation_id
    assert metadata["file_url"] == result.file_url
    assert metadata["captured_at"] == captured_at.isoformat()

    loaded = load_screen_observation(user_id=7, character_id=3, observation_id=result.observation_id)
    assert loaded.observation_id == result.observation_id
    assert loaded.path == stored_path
    assert loaded.content_type == "image/png"
    assert loaded.width == 16
    assert loaded.height == 9


@pytest.mark.asyncio
async def test_validate_screen_observation_bytes_rejects_invalid_image() -> None:
    with pytest.raises(ValidationError) as exc_info:
        await validate_screen_observation_bytes(
            file=FakeUploadFile(b"<svg></svg>", "image/svg+xml"),  # type: ignore[arg-type]
            max_bytes=1024,
        )

    assert exc_info.value.code == "INVALID_SCREEN_OBSERVATION_TYPE"


@pytest.mark.asyncio
async def test_validate_screen_observation_bytes_rejects_content_type_mismatch() -> None:
    with pytest.raises(ValidationError) as exc_info:
        await validate_screen_observation_bytes(
            file=FakeUploadFile(b"\x89PNG\r\n\x1a\nscreen", "image/jpeg"),  # type: ignore[arg-type]
            width=1920,
            height=1080,
            max_bytes=1024,
        )

    assert exc_info.value.code == "SCREEN_OBSERVATION_TYPE_MISMATCH"


def test_filesystem_storage_rolls_back_image_when_metadata_write_fails(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)
    monkeypatch.setattr(storage_paths, "SCREEN_OBSERVATION_ROOT", tmp_path / "private-screen-observations")

    def fail_write_metadata(*_: object) -> None:
        raise RuntimeError("metadata write failed")

    monkeypatch.setattr(
        storage_infrastructure,
        "write_screen_observation_metadata",
        fail_write_metadata,
    )

    with pytest.raises(RuntimeError, match="metadata write failed"):
        _store_legacy_fixture()

    assert [path for path in tmp_path.rglob("*") if path.is_file()] == []


def test_load_screen_observation_rejects_missing_metadata(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)
    private_root = tmp_path / "private-screen-observations"
    monkeypatch.setattr(storage_paths, "SCREEN_OBSERVATION_ROOT", private_root)
    observation_id = "0123456789abcdef0123456789abcdef"
    directory = private_root / "users" / "7" / "characters" / "3"
    directory.mkdir(parents=True)
    (directory / f"{observation_id}.png").write_bytes(b"\x89PNG\r\n\x1a\nscreen")

    with pytest.raises(ValidationError) as exc_info:
        load_screen_observation(user_id=7, character_id=3, observation_id=observation_id)

    assert exc_info.value.code == "SCREEN_OBSERVATION_METADATA_MISSING"


def test_load_screen_observation_rejects_corrupt_metadata(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)
    private_root = tmp_path / "private-screen-observations"
    monkeypatch.setattr(storage_paths, "SCREEN_OBSERVATION_ROOT", private_root)
    observation_id = "0123456789abcdef0123456789abcdef"
    directory = private_root / "users" / "7" / "characters" / "3"
    directory.mkdir(parents=True)
    (directory / f"{observation_id}.png").write_bytes(b"\x89PNG\r\n\x1a\nscreen")
    (directory / f"{observation_id}.json").write_text("{not-json", encoding="utf-8")

    with pytest.raises(ValidationError) as exc_info:
        load_screen_observation(user_id=7, character_id=3, observation_id=observation_id)

    assert exc_info.value.code == "SCREEN_OBSERVATION_METADATA_INVALID"


@pytest.mark.parametrize(
    ("field_name", "invalid_value"),
    (
        ("storage_key", "users/7/characters/3/other.png"),
        ("file_url", "/uploads/private.png"),
        ("content_type", "image/jpeg"),
        ("size", 999),
        ("stored_at", None),
    ),
)
def test_load_screen_observation_rejects_metadata_binding_mismatch(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    field_name: str,
    invalid_value: object,
) -> None:
    private_root = tmp_path / "private-screen-observations"
    monkeypatch.setattr(storage_paths, "SCREEN_OBSERVATION_ROOT", private_root)
    stored = _store_legacy_fixture()
    metadata_path = (private_root / stored.storage_key).with_suffix(".json")
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    metadata[field_name] = invalid_value
    metadata_path.write_text(json.dumps(metadata), encoding="utf-8")

    with pytest.raises(ValidationError) as exc_info:
        load_screen_observation(
            user_id=7,
            character_id=3,
            observation_id=stored.observation_id,
        )

    assert exc_info.value.code == "SCREEN_OBSERVATION_METADATA_INVALID"


def test_load_screen_observation_rejects_unknown_id(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(storage_paths, "UPLOAD_ROOT", tmp_path)
    monkeypatch.setattr(storage_paths, "SCREEN_OBSERVATION_ROOT", tmp_path / "private-screen-observations")

    with pytest.raises(NotFoundError) as exc_info:
        load_screen_observation(
            user_id=7,
            character_id=3,
            observation_id="0123456789abcdef0123456789abcdef",
        )

    assert exc_info.value.code == "SCREEN_OBSERVATION_NOT_FOUND"


def test_delete_screen_observation_image_removes_private_image_and_metadata(
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    private_root = tmp_path / "private-screen-observations"
    monkeypatch.setattr(storage_paths, "SCREEN_OBSERVATION_ROOT", private_root)
    stored = _store_legacy_fixture(captured_at=datetime.now(timezone.utc))

    before = resolve_screen_observation_image_state(
        user_id=7,
        character_id=3,
        observation_id=stored.observation_id,
    )
    deleted = delete_screen_observation_image(
        user_id=7,
        character_id=3,
        observation_id=stored.observation_id,
    )
    after = resolve_screen_observation_image_state(
        user_id=7,
        character_id=3,
        observation_id=stored.observation_id,
    )

    assert before.available is True
    assert deleted is True
    assert after.available is False
    assert [path for path in private_root.rglob("*") if path.is_file()] == []
