"""屏幕截图的安全解码与容器边界校验规则。"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from io import BytesIO
from typing import Literal, TypeAlias

from PIL import Image, ImageOps, UnidentifiedImageError

from app.screen_observation.domain.image import detect_screen_observation_image_type


SCREEN_OBSERVATION_MAX_WIDTH = 4096
SCREEN_OBSERVATION_MAX_HEIGHT = 4096
SCREEN_OBSERVATION_MAX_PIXELS = 3840 * 2160

ImageSource: TypeAlias = Image.Image | bytes | bytearray | memoryview
ScreenObservationImageErrorReason: TypeAlias = Literal[
    "decode_failed",
    "dimension_mismatch",
    "limit_exceeded",
    "multiframe_unsupported",
    "type_mismatch",
]

_PILLOW_FORMAT_CONTENT_TYPES = {
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "WEBP": "image/webp",
}


class ScreenObservationImageError(ValueError):
    """可安全映射为稳定 API 错误的图片输入异常。"""

    def __init__(self, reason: ScreenObservationImageErrorReason) -> None:
        self.reason = reason
        super().__init__(reason)


@dataclass(frozen=True, slots=True)
class CanonicalRGBImage:
    """纠正方向并转换为 RGB 后的确定性像素表示。"""

    width: int
    height: int
    rgb_bytes: bytes


def canonicalize_image(
    source: ImageSource,
    *,
    expected_content_type: str | None = None,
    expected_width: int | None = None,
    expected_height: int | None = None,
) -> CanonicalRGBImage:
    """把 Pillow 图片或编码图片字节规范化为完整 RGB 像素。"""

    if isinstance(source, Image.Image):
        if source.format is not None:
            return _decode_encoded_image(
                _read_encoded_pillow_source(source),
                expected_content_type=expected_content_type,
                expected_width=expected_width,
                expected_height=expected_height,
            )
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                # Pillow.Image.copy() 会先 load；必须在 copy 前校验尺寸、格式和帧数。
                _validate_opened_image_boundaries(
                    source,
                    expected_content_type=expected_content_type,
                )
                with source.copy() as opened:
                    return _canonicalize_opened_image(
                        opened,
                        expected_width=expected_width,
                        expected_height=expected_height,
                    )
        except ScreenObservationImageError:
            raise
        except (Image.DecompressionBombError, Image.DecompressionBombWarning):
            raise ScreenObservationImageError("limit_exceeded") from None
        except (UnidentifiedImageError, OSError, SyntaxError, ValueError):
            raise ScreenObservationImageError("decode_failed") from None
    if isinstance(source, (bytes, bytearray, memoryview)):
        return _decode_encoded_image(
            bytes(source),
            expected_content_type=expected_content_type,
            expected_width=expected_width,
            expected_height=expected_height,
        )
    raise TypeError("source must be a Pillow Image or encoded image bytes")


def _read_encoded_pillow_source(source: Image.Image) -> bytes:
    """从尚可追溯的 Pillow 编码源复制原始字节，复用完整容器级门禁。"""

    file_object = getattr(source, "fp", None)
    if file_object is None:
        raise ScreenObservationImageError("decode_failed")
    try:
        original_position = file_object.tell()
        file_object.seek(0)
        content = file_object.read()
        file_object.seek(original_position)
    except (AttributeError, OSError, ValueError):
        raise ScreenObservationImageError("decode_failed") from None
    if not isinstance(content, bytes):
        content = bytes(content)
    return content


def _decode_encoded_image(
    content: bytes,
    *,
    expected_content_type: str | None,
    expected_width: int | None,
    expected_height: int | None,
) -> CanonicalRGBImage:
    detected = detect_screen_observation_image_type(content)
    if detected is None:
        raise ScreenObservationImageError("decode_failed")
    detected_content_type = detected[0]
    if expected_content_type is not None and expected_content_type != detected_content_type:
        raise ScreenObservationImageError("type_mismatch")
    if detected_content_type == "image/png" and _png_declares_animation(content):
        raise ScreenObservationImageError("multiframe_unsupported")
    if detected_content_type == "image/webp" and _webp_declares_animation(content):
        raise ScreenObservationImageError("multiframe_unsupported")
    if detected_content_type == "image/jpeg":
        _validate_single_jpeg_stream(content)

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            warnings.filterwarnings(
                "error",
                message=r"Invalid APNG.*",
                category=UserWarning,
            )
            with Image.open(BytesIO(content)) as opened:
                _validate_opened_image_boundaries(
                    opened,
                    expected_content_type=detected_content_type,
                )
                opened.verify()

            with Image.open(BytesIO(content)) as opened:
                _validate_opened_image_boundaries(
                    opened,
                    expected_content_type=detected_content_type,
                )
                opened.load()
                return _canonicalize_opened_image(
                    opened,
                    expected_width=expected_width,
                    expected_height=expected_height,
                )
    except ScreenObservationImageError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise ScreenObservationImageError("limit_exceeded") from None
    except UserWarning:
        raise ScreenObservationImageError("multiframe_unsupported") from None
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError):
        raise ScreenObservationImageError("decode_failed") from None


def _png_declares_animation(content: bytes) -> bool:
    if not content.startswith(b"\x89PNG\r\n\x1a\n"):
        return False
    offset = 8
    content_length = len(content)
    while offset + 12 <= content_length:
        chunk_length = int.from_bytes(content[offset : offset + 4], "big")
        chunk_type = content[offset + 4 : offset + 8]
        chunk_end = offset + 12 + chunk_length
        if chunk_end > content_length:
            raise ScreenObservationImageError("decode_failed")
        if chunk_type == b"acTL":
            return True
        if chunk_type == b"IEND":
            if chunk_length != 0 or chunk_end != content_length:
                raise ScreenObservationImageError("decode_failed")
            return False
        offset = chunk_end
    raise ScreenObservationImageError("decode_failed")


def _webp_declares_animation(content: bytes) -> bool:
    if not (
        len(content) >= 12
        and content[:4] == b"RIFF"
        and content[8:12] == b"WEBP"
    ):
        return False
    declared_end = int.from_bytes(content[4:8], "little") + 8
    if declared_end != len(content):
        raise ScreenObservationImageError("decode_failed")

    offset = 12
    while offset < declared_end:
        if offset + 8 > declared_end:
            raise ScreenObservationImageError("decode_failed")
        chunk_type = content[offset : offset + 4]
        chunk_length = int.from_bytes(content[offset + 4 : offset + 8], "little")
        data_start = offset + 8
        data_end = data_start + chunk_length
        padded_end = data_end + (chunk_length & 1)
        if padded_end > declared_end:
            raise ScreenObservationImageError("decode_failed")
        if chunk_type in {b"ANIM", b"ANMF"}:
            return True
        if chunk_type == b"VP8X":
            if chunk_length < 1:
                raise ScreenObservationImageError("decode_failed")
            if content[data_start] & 0x02:
                return True
        offset = padded_end
    return False


def _validate_single_jpeg_stream(content: bytes) -> None:
    """严格定位 JPEG 首个 EOI，拒绝拼接在主图后的第二个数据流。"""

    if not content.startswith(b"\xff\xd8"):
        raise ScreenObservationImageError("type_mismatch")
    offset = 2
    in_scan = False
    content_length = len(content)
    while offset < content_length:
        if in_scan:
            marker_offset = content.find(b"\xff", offset)
            if marker_offset < 0:
                raise ScreenObservationImageError("decode_failed")
            marker_code_offset = marker_offset + 1
            while (
                marker_code_offset < content_length
                and content[marker_code_offset] == 0xFF
            ):
                marker_code_offset += 1
            if marker_code_offset >= content_length:
                raise ScreenObservationImageError("decode_failed")
            marker_code = content[marker_code_offset]
            if marker_code == 0x00 or 0xD0 <= marker_code <= 0xD7:
                offset = marker_code_offset + 1
                continue
            offset = marker_offset
            in_scan = False
            continue

        if content[offset] != 0xFF:
            raise ScreenObservationImageError("decode_failed")
        marker_code_offset = offset + 1
        while (
            marker_code_offset < content_length
            and content[marker_code_offset] == 0xFF
        ):
            marker_code_offset += 1
        if marker_code_offset >= content_length:
            raise ScreenObservationImageError("decode_failed")
        marker_code = content[marker_code_offset]
        offset = marker_code_offset + 1
        if marker_code == 0xD9:
            if offset != content_length:
                raise ScreenObservationImageError("decode_failed")
            return
        if marker_code in {0x00, 0xD8}:
            raise ScreenObservationImageError("decode_failed")
        if marker_code == 0x01 or 0xD0 <= marker_code <= 0xD7:
            continue
        if offset + 2 > content_length:
            raise ScreenObservationImageError("decode_failed")
        segment_length = int.from_bytes(content[offset : offset + 2], "big")
        if segment_length < 2 or offset + segment_length > content_length:
            raise ScreenObservationImageError("decode_failed")
        offset += segment_length
        if marker_code == 0xDA:
            in_scan = True
    raise ScreenObservationImageError("decode_failed")


def _validate_opened_image_boundaries(
    opened: Image.Image,
    *,
    expected_content_type: str | None = None,
) -> None:
    pillow_content_type = _PILLOW_FORMAT_CONTENT_TYPES.get(str(opened.format or "").upper())
    if expected_content_type is not None and pillow_content_type != expected_content_type:
        raise ScreenObservationImageError("type_mismatch")
    if expected_content_type is None and opened.format is not None and pillow_content_type is None:
        raise ScreenObservationImageError("type_mismatch")

    frame_count = getattr(opened, "n_frames", 1)
    if (
        isinstance(frame_count, bool)
        or not isinstance(frame_count, int)
        or frame_count != 1
        or bool(getattr(opened, "is_animated", False))
    ):
        raise ScreenObservationImageError("multiframe_unsupported")
    _validate_image_dimensions(*opened.size)


def _canonicalize_opened_image(
    opened: Image.Image,
    *,
    expected_width: int | None = None,
    expected_height: int | None = None,
) -> CanonicalRGBImage:
    try:
        transposed = ImageOps.exif_transpose(opened)
    except (OSError, SyntaxError, ValueError):
        raise ScreenObservationImageError("decode_failed") from None
    try:
        _validate_image_dimensions(*transposed.size)
        if (
            (expected_width is not None and transposed.width != expected_width)
            or (expected_height is not None and transposed.height != expected_height)
        ):
            raise ScreenObservationImageError("dimension_mismatch")
        with transposed.convert("RGB") as rgb_image:
            rgb_image.load()
            width, height = rgb_image.size
            rgb_bytes = rgb_image.tobytes()
    finally:
        if transposed is not opened:
            transposed.close()

    _validate_canonical_rgb(rgb_bytes, width=width, height=height)
    return CanonicalRGBImage(width=width, height=height, rgb_bytes=rgb_bytes)


def _validate_image_dimensions(width: int, height: int) -> None:
    if (
        not isinstance(width, int)
        or isinstance(width, bool)
        or not isinstance(height, int)
        or isinstance(height, bool)
        or width <= 0
        or height <= 0
    ):
        raise ScreenObservationImageError("decode_failed")
    if (
        width > SCREEN_OBSERVATION_MAX_WIDTH
        or height > SCREEN_OBSERVATION_MAX_HEIGHT
        or width * height > SCREEN_OBSERVATION_MAX_PIXELS
    ):
        raise ScreenObservationImageError("limit_exceeded")


def _validate_canonical_rgb(rgb_bytes: bytes, *, width: int, height: int) -> None:
    if (
        not isinstance(width, int)
        or isinstance(width, bool)
        or not 1 <= width <= 0xFFFFFFFF
    ):
        raise ValueError("width must be a positive unsigned 32-bit integer")
    if (
        not isinstance(height, int)
        or isinstance(height, bool)
        or not 1 <= height <= 0xFFFFFFFF
    ):
        raise ValueError("height must be a positive unsigned 32-bit integer")
    if len(rgb_bytes) != width * height * 3:
        raise ValueError("RGB byte length does not match width and height")


__all__ = [
    "CanonicalRGBImage",
    "SCREEN_OBSERVATION_MAX_HEIGHT",
    "SCREEN_OBSERVATION_MAX_PIXELS",
    "SCREEN_OBSERVATION_MAX_WIDTH",
    "ScreenObservationImageError",
    "canonicalize_image",
]
