"""屏幕截图轻量格式与尺寸安全校验。"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from io import BytesIO
from typing import Literal, TypeAlias

from PIL import Image, UnidentifiedImageError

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
_EXIF_ORIENTATION_TAG = 0x0112
_EXIF_TRANSPOSE_DIMENSIONS = frozenset({5, 6, 7, 8})


class ScreenObservationImageError(ValueError):
    """可安全映射为稳定 API 错误的图片输入异常。"""

    def __init__(self, reason: ScreenObservationImageErrorReason) -> None:
        self.reason = reason
        super().__init__(reason)


@dataclass(frozen=True, slots=True)
class CanonicalImageInfo:
    """单帧解码并按 EXIF 方向规范化后的图像尺寸元数据。"""

    width: int
    height: int


def canonicalize_image(
    source: ImageSource,
    *,
    expected_content_type: str | None = None,
    expected_width: int | None = None,
    expected_height: int | None = None,
) -> CanonicalImageInfo:
    """校验截图格式、单帧限制与分辨率边界，返回 EXIF 纠正后的尺寸。"""
    if isinstance(source, Image.Image):
        return _validate_pillow_image(
            source,
            expected_content_type=expected_content_type,
            expected_width=expected_width,
            expected_height=expected_height,
        )
    if not isinstance(source, (bytes, bytearray, memoryview)):
        raise TypeError("source must be a Pillow Image or encoded image bytes")

    content = bytes(source)
    detected = detect_screen_observation_image_type(content)
    if detected is None:
        raise ScreenObservationImageError("decode_failed")
    detected_content_type = detected[0]
    if expected_content_type is not None and expected_content_type != detected_content_type:
        raise ScreenObservationImageError("type_mismatch")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(content)) as opened:
                return _validate_pillow_image(
                    opened,
                    expected_content_type=detected_content_type,
                    expected_width=expected_width,
                    expected_height=expected_height,
                )
    except ScreenObservationImageError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise ScreenObservationImageError("limit_exceeded") from None
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError):
        raise ScreenObservationImageError("decode_failed") from None


def _validate_pillow_image(
    opened: Image.Image,
    *,
    expected_content_type: str | None,
    expected_width: int | None,
    expected_height: int | None,
) -> CanonicalImageInfo:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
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

            width, height = opened.size
            _validate_image_dimensions(width, height)
            opened.load()

            exif = opened.getexif()
            orientation = exif.get(_EXIF_ORIENTATION_TAG) if exif else None
            if orientation in _EXIF_TRANSPOSE_DIMENSIONS:
                width, height = height, width

            _validate_image_dimensions(width, height)
            if (
                (expected_width is not None and width != expected_width)
                or (expected_height is not None and height != expected_height)
            ):
                raise ScreenObservationImageError("dimension_mismatch")

            return CanonicalImageInfo(width=width, height=height)
    except ScreenObservationImageError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise ScreenObservationImageError("limit_exceeded") from None
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, TypeError):
        raise ScreenObservationImageError("decode_failed") from None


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


__all__ = [
    "CanonicalImageInfo",
    "SCREEN_OBSERVATION_MAX_HEIGHT",
    "SCREEN_OBSERVATION_MAX_PIXELS",
    "SCREEN_OBSERVATION_MAX_WIDTH",
    "ScreenObservationImageError",
    "canonicalize_image",
]
