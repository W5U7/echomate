"""屏幕截图 application 编排的纯单元测试。"""

from __future__ import annotations

from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from threading import get_ident
from typing import Any

import pytest
from PIL import Image

from app.core.errors import ValidationError
from app.screen_observation.application import observations as observations_module
from app.screen_observation.application.observations import (
    delete_screen_observation_image,
    resolve_screen_observation_image_state,
    validate_screen_observation_bytes,
)
from app.screen_observation.application.validation import (
    validate_captured_at,
    validate_source_name,
)
from app.screen_observation.contracts import LoadedScreenObservation, StoredScreenObservation
from app.screen_observation.domain.image_similarity import SCREEN_OBSERVATION_MAX_WIDTH


class FakeUploadFile:
    def __init__(self, content: bytes, content_type: str = "image/png") -> None:
        self._content = content
        self.content_type = content_type

    async def read(self, size: int = -1) -> bytes:
        return self._content if size < 0 else self._content[:size]


def _png_bytes(*, width: int = 16, height: int = 9) -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (width, height), (20, 40, 60)).save(buffer, format="PNG")
    return buffer.getvalue()


def _animated_png_bytes() -> bytes:
    buffer = BytesIO()
    first = Image.new("RGB", (16, 9), (20, 40, 60))
    second = Image.new("RGB", (16, 9), (60, 40, 20))
    first.save(
        buffer,
        format="PNG",
        save_all=True,
        append_images=[second],
        duration=100,
        loop=0,
    )
    return buffer.getvalue()


class FakeStorage:
    def __init__(self) -> None:
        self.loaded: LoadedScreenObservation | None = None
        self.deleted: list[tuple[int, int, str]] = []

    def get_root(self) -> Path:
        return Path("private-screen-observations")

    def store(self, **kwargs: Any) -> StoredScreenObservation:
        raise AssertionError("production path must not persist images to disk")

    def load(self, **_: Any) -> LoadedScreenObservation:
        assert self.loaded is not None
        return self.loaded

    def delete(self, *, user_id: int, character_id: int, observation_id: str) -> bool:
        self.deleted.append((user_id, character_id, observation_id))
        return True


@pytest.mark.asyncio
async def test_validate_bytes_returns_canonical_image_metadata_in_memory() -> None:
    png_bytes = _png_bytes()

    validated = await validate_screen_observation_bytes(
        file=FakeUploadFile(png_bytes),
        width=16,
        height=9,
        max_bytes=1024,
    )

    assert validated.content == png_bytes
    assert validated.content_type == "image/png"
    assert validated.extension == ".png"
    assert validated.size == len(png_bytes)
    assert validated.width == 16
    assert validated.height == 9


@pytest.mark.asyncio
async def test_validate_bytes_decodes_image_off_the_event_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    event_loop_thread = get_ident()
    decode_threads: list[int] = []
    original = observations_module.canonicalize_image

    def recording_decoder(*args: Any, **kwargs: Any) -> Any:
        decode_threads.append(get_ident())
        return original(*args, **kwargs)

    monkeypatch.setattr(observations_module, "canonicalize_image", recording_decoder)

    await validate_screen_observation_bytes(
        file=FakeUploadFile(_png_bytes()),
        width=16,
        height=9,
    )

    assert decode_threads
    assert all(thread_id != event_loop_thread for thread_id in decode_threads)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("content", "width", "height", "expected_code"),
    (
        (
            b"\x89PNG\r\n\x1a\nnot-a-complete-png",
            16,
            9,
            "INVALID_SCREEN_OBSERVATION_IMAGE",
        ),
        (
            _png_bytes(),
            15,
            9,
            "SCREEN_OBSERVATION_IMAGE_DIMENSION_MISMATCH",
        ),
        (
            _animated_png_bytes(),
            16,
            9,
            "SCREEN_OBSERVATION_MULTIFRAME_UNSUPPORTED",
        ),
        (
            _png_bytes(),
            SCREEN_OBSERVATION_MAX_WIDTH + 1,
            1,
            "SCREEN_OBSERVATION_IMAGE_LIMIT_EXCEEDED",
        ),
    ),
)
async def test_validate_bytes_rejects_unsafe_images(
    content: bytes,
    width: int,
    height: int,
    expected_code: str,
) -> None:
    with pytest.raises(ValidationError) as exc_info:
        await validate_screen_observation_bytes(
            file=FakeUploadFile(content),
            width=width,
            height=height,
        )

    assert exc_info.value.code == expected_code


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("width", "height", "expected_code"),
    (
        (None, 1080, "SCREEN_OBSERVATION_METADATA_REQUIRED"),
        (0, 1080, "SCREEN_OBSERVATION_METADATA_INVALID"),
        (1920, None, "SCREEN_OBSERVATION_METADATA_REQUIRED"),
    ),
)
async def test_validate_bytes_rejects_invalid_declared_dimensions(
    width: int | None,
    height: int | None,
    expected_code: str,
) -> None:
    with pytest.raises(ValidationError) as exc_info:
        await validate_screen_observation_bytes(
            file=FakeUploadFile(b"\x89PNG\r\n\x1a\nscreen"),
            width=width,
            height=height,
            max_bytes=1024,
        )

    assert exc_info.value.code == expected_code


@pytest.mark.parametrize(
    ("validator", "invalid_value", "expected_code"),
    (
        (validate_captured_at, None, "SCREEN_OBSERVATION_METADATA_REQUIRED"),
        (validate_source_name, None, "SCREEN_OBSERVATION_METADATA_REQUIRED"),
        (validate_source_name, "   ", "SCREEN_OBSERVATION_METADATA_REQUIRED"),
        (validate_source_name, "x" * 121, "SCREEN_OBSERVATION_METADATA_INVALID"),
    ),
)
def test_metadata_validators_reject_invalid_values(
    validator: Any,
    invalid_value: object,
    expected_code: str,
) -> None:
    with pytest.raises(ValidationError) as exc_info:
        validator(invalid_value)

    assert exc_info.value.code == expected_code


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("content", "max_bytes", "expected_code"),
    (
        (b"", 1024, "EMPTY_SCREEN_OBSERVATION_FILE"),
        (b"\x89PNG\r\n\x1a\nx", 8, "SCREEN_OBSERVATION_TOO_LARGE"),
    ),
)
async def test_validate_bytes_rejects_empty_or_oversized_content(
    content: bytes,
    max_bytes: int,
    expected_code: str,
) -> None:
    with pytest.raises(ValidationError) as exc_info:
        await validate_screen_observation_bytes(
            file=FakeUploadFile(content),
            width=1920,
            height=1080,
            max_bytes=max_bytes,
        )

    assert exc_info.value.code == expected_code


def test_resolve_state_remains_available_until_explicit_deletion(
    tmp_path: Path,
) -> None:
    storage = FakeStorage()
    stored_at = datetime(2026, 7, 11, 9, 30, tzinfo=timezone.utc)
    observation_id = "0123456789abcdef0123456789abcdef"
    storage.loaded = LoadedScreenObservation(
        observation_id=observation_id,
        storage_key=f"users/7/characters/3/{observation_id}.png",
        file_url="/unexpected-gateway-url",
        content_type="image/png",
        size=16,
        width=1920,
        height=1080,
        source_name="Screen 1",
        captured_at=stored_at,
        stored_at=stored_at,
        path=tmp_path / f"{observation_id}.png",
    )

    state = resolve_screen_observation_image_state(
        storage=storage,
        user_id=7,
        character_id=3,
        observation_id=observation_id,
    )
    assert state.available is True
    assert state.file_url == (
        f"/api/debug/screen-observations/{observation_id}/image"
    )
    assert storage.deleted == []

    assert delete_screen_observation_image(
        storage=storage,
        user_id=7,
        character_id=3,
        observation_id=observation_id,
    ) is True
    assert storage.deleted == [(7, 3, observation_id)]
