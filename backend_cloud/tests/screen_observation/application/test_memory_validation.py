from __future__ import annotations

from io import BytesIO
from pathlib import Path
from threading import get_ident

import pytest
from PIL import Image

from app.core.errors import ValidationError
from app.screen_observation.application import observations as observations_module
from app.screen_observation.public import validate_screen_observation_bytes


class _BytesUpload:
    def __init__(self, payload: bytes, *, content_type: str = "image/webp") -> None:
        self._payload = payload
        self._offset = 0
        self.content_type = content_type
        self.filename = "frame.webp"

    async def read(self, size: int = -1) -> bytes:
        if size < 0:
            chunk = self._payload[self._offset :]
            self._offset = len(self._payload)
            return chunk
        chunk = self._payload[self._offset : self._offset + size]
        self._offset += len(chunk)
        return chunk


def _webp_bytes(size: tuple[int, int] = (320, 180)) -> bytes:
    buf = BytesIO()
    Image.new("RGB", size, (42, 88, 130)).save(buf, format="WEBP")
    return buf.getvalue()


@pytest.mark.asyncio
async def test_validate_screen_observation_bytes_decodes_in_worker_thread_with_zero_disk_writes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    loop_thread = get_ident()
    decode_threads: list[int] = []
    disk_writes: list[object] = []
    original_canonicalize = observations_module.canonicalize_image

    def spy_canonicalize(content: bytes, **kwargs: object):
        decode_threads.append(get_ident())
        return original_canonicalize(content, **kwargs)

    def forbid_write(self: Path, *_args: object, **_kwargs: object) -> int:
        disk_writes.append(self)
        raise AssertionError("validate_screen_observation_bytes must not write to disk")

    monkeypatch.setattr(observations_module, "canonicalize_image", spy_canonicalize)
    monkeypatch.setattr(Path, "write_bytes", forbid_write)

    raw = _webp_bytes()
    validated = await validate_screen_observation_bytes(
        file=_BytesUpload(raw),
        width=320,
        height=180,
        max_bytes=512 * 1024,
    )

    assert decode_threads and decode_threads[0] != loop_thread
    assert disk_writes == []
    assert validated.content == raw
    assert validated.content_type == "image/webp"
    assert validated.width == 320
    assert validated.height == 180
    assert validated.size == len(raw)


@pytest.mark.asyncio
async def test_validate_screen_observation_bytes_rejects_corrupt_bytes() -> None:
    with pytest.raises(ValidationError) as magic_exc:
        await validate_screen_observation_bytes(
            file=_BytesUpload(b"not-a-valid-image-payload"),
            max_bytes=512 * 1024,
        )
    assert magic_exc.value.code == "INVALID_SCREEN_OBSERVATION_TYPE"

    with pytest.raises(ValidationError) as decode_exc:
        await validate_screen_observation_bytes(
            file=_BytesUpload(b"\x89PNG\r\n\x1a\ncorrupt-body", content_type="image/png"),
            max_bytes=512 * 1024,
        )
    assert decode_exc.value.code == "INVALID_SCREEN_OBSERVATION_IMAGE"
