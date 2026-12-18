"""屏幕观察图片解码的格式、资源和语义边界合同。"""

from __future__ import annotations

import zlib
from io import BytesIO

import pytest
from PIL import Image

from app.screen_observation.domain import image_similarity as image_safety
from app.screen_observation.domain.image_similarity import (
    ScreenObservationImageError,
    canonicalize_image,
)


def _encode_static_image(
    image_format: str,
    *,
    size: tuple[int, int] = (3, 2),
) -> bytes:
    buffer = BytesIO()
    image = Image.new("RGB", size, (21, 83, 145))
    save_options: dict[str, object] = {}
    if image_format == "JPEG":
        save_options = {"quality": 95, "subsampling": 0}
    elif image_format == "WEBP":
        save_options = {"lossless": True}
    image.save(buffer, format=image_format, **save_options)
    return buffer.getvalue()


@pytest.mark.parametrize(
    ("image_format", "content_type"),
    (
        ("PNG", "image/png"),
        ("JPEG", "image/jpeg"),
        ("WEBP", "image/webp"),
    ),
)
def test_static_supported_images_are_strictly_decoded(
    image_format: str,
    content_type: str,
) -> None:
    content = _encode_static_image(image_format)

    canonical = canonicalize_image(
        content,
        expected_content_type=content_type,
        expected_width=3,
        expected_height=2,
    )

    assert (canonical.width, canonical.height) == (3, 2)
    assert not hasattr(canonical, "rgb_bytes")


@pytest.mark.parametrize(
    "content",
    (
        b"\x89PNG\r\n\x1a\nscreen",
        b"\xff\xd8\xff\xe0not-a-jpeg",
        b"RIFF\x14\x00\x00\x00WEBPnot-a-webp",
    ),
)
def test_magic_header_without_a_decodable_image_is_rejected(content: bytes) -> None:
    with pytest.raises(ScreenObservationImageError) as exc_info:
        canonicalize_image(content)

    assert exc_info.value.reason == "decode_failed"


@pytest.mark.parametrize("image_format", ("PNG", "JPEG", "WEBP"))
def test_truncated_supported_image_is_rejected(image_format: str) -> None:
    content = _encode_static_image(image_format)
    truncated = content[: max(12, len(content) // 2)]

    with pytest.raises(ScreenObservationImageError) as exc_info:
        canonicalize_image(truncated)

    assert exc_info.value.reason == "decode_failed"


def test_declared_mime_must_match_detected_file_type() -> None:
    with pytest.raises(ScreenObservationImageError) as exc_info:
        canonicalize_image(
            _encode_static_image("PNG"),
            expected_content_type="image/jpeg",
        )

    assert exc_info.value.reason == "type_mismatch"


def test_pillow_format_must_match_the_magic_header_detection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    content = _encode_static_image("PNG")
    monkeypatch.setattr(
        image_safety,
        "detect_screen_observation_image_type",
        lambda _: ("image/jpeg", ".jpg"),
    )

    with pytest.raises(ScreenObservationImageError) as exc_info:
        canonicalize_image(content)

    assert exc_info.value.reason == "type_mismatch"


@pytest.mark.parametrize(
    ("expected_width", "expected_height"),
    ((4, 2), (3, 1)),
)
def test_declared_dimensions_must_match_canonical_dimensions(
    expected_width: int,
    expected_height: int,
) -> None:
    with pytest.raises(ScreenObservationImageError) as exc_info:
        canonicalize_image(
            _encode_static_image("PNG", size=(3, 2)),
            expected_width=expected_width,
            expected_height=expected_height,
        )

    assert exc_info.value.reason == "dimension_mismatch"


def test_exif_orientation_is_applied_before_declared_dimension_binding() -> None:
    image = Image.new("RGB", (3, 2), (21, 83, 145))
    exif = Image.Exif()
    exif[0x0112] = 6
    buffer = BytesIO()
    image.save(
        buffer,
        format="JPEG",
        quality=95,
        subsampling=0,
        exif=exif,
    )
    content = buffer.getvalue()

    canonical = canonicalize_image(
        content,
        expected_content_type="image/jpeg",
        expected_width=2,
        expected_height=3,
    )

    assert (canonical.width, canonical.height) == (2, 3)
    with pytest.raises(ScreenObservationImageError) as exc_info:
        canonicalize_image(
            content,
            expected_content_type="image/jpeg",
            expected_width=3,
            expected_height=2,
        )
    assert exc_info.value.reason == "dimension_mismatch"


def test_apng_with_multiple_frames_is_rejected() -> None:
    first = Image.new("RGB", (3, 2), "black")
    second = Image.new("RGB", (3, 2), "white")
    buffer = BytesIO()
    first.save(
        buffer,
        format="PNG",
        save_all=True,
        append_images=[second],
        duration=100,
        loop=0,
    )

    with pytest.raises(ScreenObservationImageError) as exc_info:
        canonicalize_image(
            buffer.getvalue(),
            expected_content_type="image/png",
        )

    assert exc_info.value.reason == "multiframe_unsupported"


def test_malformed_apng_cannot_downgrade_to_an_apparently_static_png() -> None:
    first = Image.new("RGB", (3, 2), "black")
    second = Image.new("RGB", (3, 2), "white")
    buffer = BytesIO()
    first.save(
        buffer,
        format="PNG",
        save_all=True,
        append_images=[second],
        duration=100,
        loop=0,
    )
    content = buffer.getvalue()
    actl_offset = content.index(b"acTL") - 4
    actl_length = int.from_bytes(content[actl_offset : actl_offset + 4], "big")
    actl_end = actl_offset + 12 + actl_length
    duplicate_data = content[actl_offset + 8 : actl_offset + 8 + actl_length]
    duplicate_chunk = (
        actl_length.to_bytes(4, "big")
        + b"acTL"
        + duplicate_data
        + zlib.crc32(b"acTL" + duplicate_data).to_bytes(4, "big")
    )
    malformed = content[:actl_end] + duplicate_chunk + content[actl_end:]

    with pytest.raises(ScreenObservationImageError) as exc_info:
        canonicalize_image(malformed, expected_content_type="image/png")

    assert exc_info.value.reason == "multiframe_unsupported"


def test_malformed_animated_webp_cannot_downgrade_to_a_static_frame() -> None:
    first = Image.new("RGB", (3, 2), "black")
    second = Image.new("RGB", (3, 2), "white")
    buffer = BytesIO()
    first.save(
        buffer,
        format="WEBP",
        save_all=True,
        append_images=[second],
        duration=100,
        loop=0,
        lossless=True,
    )
    malformed = bytearray(buffer.getvalue())
    first_frame_offset = malformed.index(b"ANMF")
    malformed[first_frame_offset : first_frame_offset + 4] = b"JUNK"

    with pytest.raises(ScreenObservationImageError) as exc_info:
        canonicalize_image(bytes(malformed), expected_content_type="image/webp")

    assert exc_info.value.reason == "multiframe_unsupported"


@pytest.mark.parametrize("image_format", ("PNG", "JPEG"))
def test_second_image_appended_after_the_main_stream_is_rejected(
    image_format: str,
) -> None:
    first = _encode_static_image(image_format)
    second = _encode_static_image(image_format, size=(2, 3))

    with pytest.raises(ScreenObservationImageError) as exc_info:
        canonicalize_image(first + second)

    assert exc_info.value.reason == "decode_failed"


def test_dimension_and_pixel_limits_accept_the_boundary_and_reject_above_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(image_safety, "SCREEN_OBSERVATION_MAX_WIDTH", 4)
    monkeypatch.setattr(image_safety, "SCREEN_OBSERVATION_MAX_HEIGHT", 3)
    monkeypatch.setattr(image_safety, "SCREEN_OBSERVATION_MAX_PIXELS", 12)

    accepted = canonicalize_image(_encode_static_image("PNG", size=(4, 3)))
    assert (accepted.width, accepted.height) == (4, 3)

    for rejected_size in ((5, 2), (2, 4), (4, 4)):
        with pytest.raises(ScreenObservationImageError) as exc_info:
            canonicalize_image(
                _encode_static_image("PNG", size=rejected_size),
            )
        assert exc_info.value.reason == "limit_exceeded"


@pytest.mark.parametrize(
    "bomb_type",
    (Image.DecompressionBombError, Image.DecompressionBombWarning),
)
def test_pillow_decompression_bombs_map_to_the_stable_limit_error(
    monkeypatch: pytest.MonkeyPatch,
    bomb_type: type[BaseException],
) -> None:
    def raise_bomb(*_: object, **__: object) -> Image.Image:
        raise bomb_type("sensitive decoder detail")

    monkeypatch.setattr(image_safety.Image, "open", raise_bomb)

    with pytest.raises(ScreenObservationImageError) as exc_info:
        canonicalize_image(_encode_static_image("PNG"))

    assert exc_info.value.reason == "limit_exceeded"
    assert str(exc_info.value) == "limit_exceeded"


def test_encoded_image_is_decoded_in_single_pass_without_double_open(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    real_open = image_safety.Image.open
    opened_images: list[Image.Image] = []

    def track_open(*args: object, **kwargs: object) -> Image.Image:
        opened = real_open(*args, **kwargs)
        opened_images.append(opened)
        return opened

    monkeypatch.setattr(image_safety.Image, "open", track_open)

    canonical = canonicalize_image(_encode_static_image("PNG"))

    assert (canonical.width, canonical.height) == (3, 2)
    assert len(opened_images) == 1


def test_pillow_image_is_validated_before_copy_or_load(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    content = _encode_static_image("PNG", size=(5, 2))
    monkeypatch.setattr(image_safety, "SCREEN_OBSERVATION_MAX_WIDTH", 4)
    with Image.open(BytesIO(content)) as opened:
        load_calls = 0
        original_load = opened.load

        def track_load(*args: object, **kwargs: object) -> object:
            nonlocal load_calls
            load_calls += 1
            return original_load(*args, **kwargs)

        monkeypatch.setattr(opened, "load", track_load)
        with pytest.raises(ScreenObservationImageError) as exc_info:
            canonicalize_image(opened)

    assert exc_info.value.reason == "limit_exceeded"
    assert load_calls == 0


def test_pillow_image_preserves_format_and_multiframe_validation() -> None:
    jpeg_content = _encode_static_image("JPEG")
    with Image.open(BytesIO(jpeg_content)) as opened:
        with pytest.raises(ScreenObservationImageError) as exc_info:
            canonicalize_image(opened, expected_content_type="image/png")
    assert exc_info.value.reason == "type_mismatch"

    first = Image.new("RGB", (3, 2), "black")
    second = Image.new("RGB", (3, 2), "white")
    buffer = BytesIO()
    first.save(
        buffer,
        format="PNG",
        save_all=True,
        append_images=[second],
        duration=100,
        loop=0,
    )
    with Image.open(BytesIO(buffer.getvalue())) as opened:
        with pytest.raises(ScreenObservationImageError) as exc_info:
            canonicalize_image(opened, expected_content_type="image/png")
    assert exc_info.value.reason == "multiframe_unsupported"
