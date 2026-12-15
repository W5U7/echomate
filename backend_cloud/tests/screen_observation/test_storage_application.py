"""屏幕截图 application 编排的纯单元测试。"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from threading import Event, get_ident
from typing import Any

import pytest
from PIL import Image

from app.core.errors import ValidationError
from app.screen_observation.application import observations as observations_module
from app.screen_observation.application.observations import (
    delete_screen_observation_image,
    resolve_screen_observation_image_state,
    save_screen_observation_upload,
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
        self.events: list[str] = []
        self.store_kwargs: dict[str, Any] = {}
        self.store_thread_ids: list[int] = []
        self.loaded: LoadedScreenObservation | None = None
        self.deleted: list[tuple[int, int, str]] = []

    def get_root(self) -> Path:
        return Path("private-screen-observations")

    def store(self, **kwargs: Any) -> StoredScreenObservation:
        self.events.append("store")
        self.store_thread_ids.append(get_ident())
        self.store_kwargs = kwargs
        return StoredScreenObservation(
            observation_id=kwargs["observation_id"],
            storage_key=(
                f"users/{kwargs['user_id']}/characters/{kwargs['character_id']}/"
                f"{kwargs['observation_id']}{kwargs['extension']}"
            ),
            file_url=f"/api/debug/screen-observations/{kwargs['observation_id']}/image",
            content_type=kwargs["content_type"],
            size=len(kwargs["content"]),
            width=kwargs["width"],
            height=kwargs["height"],
            source_name=kwargs["source_name"],
            captured_at=kwargs["captured_at"],
            stored_at=kwargs["stored_at"],
        )

    def load(self, **_: Any) -> LoadedScreenObservation:
        assert self.loaded is not None
        return self.loaded

    def delete(self, *, user_id: int, character_id: int, observation_id: str) -> bool:
        self.deleted.append((user_id, character_id, observation_id))
        return True

@pytest.mark.asyncio
async def test_save_persists_with_injected_storage(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(observations_module, "SCREEN_OBSERVATION_MAX_BYTES", 1024)
    storage = FakeStorage()
    captured_at = datetime(2026, 7, 11, 9, 30, tzinfo=timezone.utc)

    stored = await save_screen_observation_upload(
        storage=storage,
        file=FakeUploadFile(_png_bytes()),
        user_id=7,
        character_id=3,
        source_name="  Screen 1  ",
        captured_at=captured_at,
        width=16,
        height=9,
    )

    assert storage.events == ["store"]
    assert storage.store_kwargs["content_type"] == "image/png"
    assert storage.store_kwargs["extension"] == ".png"
    assert storage.store_kwargs["source_name"] == "Screen 1"
    assert storage.store_thread_ids != [get_ident()]
    assert stored.captured_at == captured_at


@pytest.mark.asyncio
async def test_save_decodes_image_off_the_event_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    storage = FakeStorage()
    event_loop_thread = get_ident()
    decode_threads: list[int] = []
    original = observations_module.canonicalize_image

    def recording_decoder(*args: Any, **kwargs: Any) -> Any:
        decode_threads.append(get_ident())
        return original(*args, **kwargs)

    monkeypatch.setattr(observations_module, "canonicalize_image", recording_decoder)

    await save_screen_observation_upload(
        storage=storage,
        file=FakeUploadFile(_png_bytes()),
        user_id=7,
        character_id=3,
        source_name="Screen 1",
        captured_at=datetime(2026, 7, 11, 9, 30, tzinfo=timezone.utc),
        width=16,
        height=9,
    )

    assert decode_threads
    assert all(thread_id != event_loop_thread for thread_id in decode_threads)


@pytest.mark.asyncio
async def test_cancelled_store_waits_for_worker_and_removes_completed_file(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    storage = FakeStorage()
    store_started = Event()
    release_store = Event()
    original_store = storage.store

    def blocking_store(**kwargs: Any) -> StoredScreenObservation:
        store_started.set()
        assert release_store.wait(timeout=5)
        return original_store(**kwargs)

    monkeypatch.setattr(storage, "store", blocking_store)
    task = asyncio.create_task(
        save_screen_observation_upload(
            storage=storage,
            file=FakeUploadFile(_png_bytes()),
            user_id=7,
            character_id=3,
            source_name="Screen 1",
            captured_at=datetime(2026, 7, 11, 9, 30, tzinfo=timezone.utc),
            width=16,
            height=9,
        )
    )

    async def wait_for_store() -> None:
        while not store_started.is_set():
            await asyncio.sleep(0.005)

    await asyncio.wait_for(wait_for_store(), timeout=2)
    task.cancel()
    await asyncio.sleep(0.05)
    assert task.done() is False

    release_store.set()
    with pytest.raises(asyncio.CancelledError):
        await task

    observation_id = storage.store_kwargs["observation_id"]
    assert storage.deleted == [(7, 3, observation_id)]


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
async def test_save_rejects_unsafe_images_before_storage(
    content: bytes,
    width: int,
    height: int,
    expected_code: str,
) -> None:
    storage = FakeStorage()

    with pytest.raises(ValidationError) as exc_info:
        await save_screen_observation_upload(
            storage=storage,
            file=FakeUploadFile(content),
            user_id=7,
            character_id=3,
            source_name="Screen 1",
            captured_at=datetime(2026, 7, 11, 9, 30, tzinfo=timezone.utc),
            width=width,
            height=height,
        )

    assert exc_info.value.code == expected_code
    assert storage.events == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("field_name", "invalid_value", "expected_code"),
    (
        ("captured_at", None, "SCREEN_OBSERVATION_METADATA_REQUIRED"),
        ("width", None, "SCREEN_OBSERVATION_METADATA_REQUIRED"),
        ("width", 0, "SCREEN_OBSERVATION_METADATA_INVALID"),
        ("height", None, "SCREEN_OBSERVATION_METADATA_REQUIRED"),
        ("source_name", None, "SCREEN_OBSERVATION_METADATA_REQUIRED"),
        ("source_name", "   ", "SCREEN_OBSERVATION_METADATA_REQUIRED"),
        ("source_name", "x" * 121, "SCREEN_OBSERVATION_METADATA_INVALID"),
    ),
)
async def test_save_preserves_required_metadata_validation(
    monkeypatch: pytest.MonkeyPatch,
    field_name: str,
    invalid_value: object,
    expected_code: str,
) -> None:
    monkeypatch.setattr(observations_module, "SCREEN_OBSERVATION_MAX_BYTES", 1024)
    storage = FakeStorage()
    arguments: dict[str, Any] = {
        "captured_at": datetime(2026, 7, 11, 9, 30, tzinfo=timezone.utc),
        "width": 1920,
        "height": 1080,
        "source_name": "Screen 1",
    }
    arguments[field_name] = invalid_value

    with pytest.raises(ValidationError) as exc_info:
        await save_screen_observation_upload(
            storage=storage,
            file=FakeUploadFile(b"\x89PNG\r\n\x1a\nscreen"),
            user_id=7,
            character_id=3,
            **arguments,
        )

    assert exc_info.value.code == expected_code
    assert storage.events == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("content", "max_bytes", "expected_code"),
    (
        (b"", 1024, "EMPTY_SCREEN_OBSERVATION_FILE"),
        (b"\x89PNG\r\n\x1a\nx", 8, "SCREEN_OBSERVATION_TOO_LARGE"),
    ),
)
async def test_save_rejects_empty_or_oversized_content(
    monkeypatch: pytest.MonkeyPatch,
    content: bytes,
    max_bytes: int,
    expected_code: str,
) -> None:
    monkeypatch.setattr(observations_module, "SCREEN_OBSERVATION_MAX_BYTES", max_bytes)
    storage = FakeStorage()

    with pytest.raises(ValidationError) as exc_info:
        await save_screen_observation_upload(
            storage=storage,
            file=FakeUploadFile(content),
            user_id=7,
            character_id=3,
            source_name="Screen 1",
            captured_at=datetime(2026, 7, 11, 9, 30, tzinfo=timezone.utc),
            width=1920,
            height=1080,
        )

    assert exc_info.value.code == expected_code
    assert storage.events == []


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
