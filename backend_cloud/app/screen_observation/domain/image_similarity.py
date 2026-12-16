"""屏幕截图的版本化指纹与本地差异判定规则。"""

from __future__ import annotations

import hashlib
import hmac
import re
import struct
import warnings
from dataclasses import dataclass
from io import BytesIO
from math import isfinite
from typing import Literal, TypeAlias

from PIL import Image, ImageOps, UnidentifiedImageError

from app.screen_observation.domain.image import detect_screen_observation_image_type


COMPARE_WIDTH = 64
COMPARE_HEIGHT = 36
GRID_DIFF_MAX_WIDTH = 128
GRID_DIFF_MAX_HEIGHT = 72
GRID_DIFF_COLS = 8
GRID_DIFF_ROWS = 6
GRID_LUMA_DELTA_THRESHOLD = 18
LOCAL_MAJOR_BLOCK_CHANGED_RATIO = 0.30
JITTER_MAX_BLOCKS = 1
JITTER_MAX_GLOBAL_RATIO = 0.015
DHASH_SIZE = 16
DHASH_BITS = DHASH_SIZE * DHASH_SIZE
PIXEL_DELTA_THRESHOLD = 24

SCREEN_OBSERVATION_MAX_WIDTH = 4096
SCREEN_OBSERVATION_MAX_HEIGHT = 4096
SCREEN_OBSERVATION_MAX_PIXELS = 3840 * 2160

UNCHANGED_HASH_SIMILARITY = 0.97
UNCHANGED_CHANGED_PIXEL_RATIO = 0.01
MINOR_HASH_SIMILARITY = 0.90
MINOR_CHANGED_PIXEL_RATIO = 0.08

EXACT_FINGERPRINT_ALGORITHM = "rgbhmac256"
PERCEPTUAL_FINGERPRINT_ALGORITHM = "dhash256"
FINGERPRINT_VERSION = "v1"

_EXACT_FINGERPRINT_DOMAIN = b"echomate.screen-observation.rgbhmac256-v1\x00"
_DIGEST_HEX_LENGTH = hashlib.sha256().digest_size * 2
_KEY_ID_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,31}")
_EXACT_FINGERPRINT_PATTERN = re.compile(
    rf"(?P<algorithm>{EXACT_FINGERPRINT_ALGORITHM})-"
    rf"(?P<version>v[1-9][0-9]*):"
    rf"(?P<key_id>[A-Za-z0-9][A-Za-z0-9._-]{{0,31}}):"
    rf"(?P<digest>[0-9a-f]{{{_DIGEST_HEX_LENGTH}}})"
)
_PERCEPTUAL_FINGERPRINT_PATTERN = re.compile(
    rf"(?P<algorithm>{PERCEPTUAL_FINGERPRINT_ALGORITHM})-"
    rf"(?P<version>v[1-9][0-9]*):"
    rf"(?P<digest>[0-9a-f]{{{_DIGEST_HEX_LENGTH}}})"
)

ImageSource: TypeAlias = Image.Image | bytes | bytearray | memoryview
LocalChangeLevel: TypeAlias = Literal["unchanged", "minor", "candidate_major"]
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


@dataclass(frozen=True, slots=True)
class ImageFeatures:
    """一张图片参与精确和感知比较所需的纯数据。"""

    canonical: CanonicalRGBImage
    dhash_fingerprint: str
    thumbnail_rgb: bytes


@dataclass(frozen=True, slots=True)
class GridBlockDiffResult:
    """8×6 网格局部突变与全屏亮度变化比例结果。"""

    changed_pixel_ratio: float
    max_block_changed_ratio: float
    active_block_count: int
    block_ratios: tuple[float, ...]


@dataclass(frozen=True, slots=True)
class ParsedFingerprint:
    """经过语法校验、但不一定是当前实现支持版本的指纹。"""

    algorithm: str
    version: str
    digest_hex: str
    key_id: str | None = None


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


def create_exact_fingerprint(
    rgb_bytes: bytes | bytearray | memoryview,
    width: int,
    height: int,
    *,
    hmac_key: bytes | bytearray | memoryview,
    key_id: str,
) -> str:
    """为完整 canonical RGB 像素生成带密钥版本的 HMAC-SHA256 指纹。

    宽高使用无符号 32 位大端序写入 HMAC 消息，避免相同字节序列在不同
    图片形状下被视为同一张图片。指纹只在相同算法版本和 ``key_id`` 下可比。
    """

    pixels = bytes(rgb_bytes)
    key = bytes(hmac_key)
    _validate_canonical_rgb(pixels, width=width, height=height)
    if not key:
        raise ValueError("hmac_key must not be empty")
    if _KEY_ID_PATTERN.fullmatch(key_id) is None:
        raise ValueError("key_id must be 1-32 ASCII letters, digits, '.', '_' or '-'")

    message = _EXACT_FINGERPRINT_DOMAIN + struct.pack(">II", width, height) + pixels
    digest = hmac.new(key, message, hashlib.sha256).hexdigest()
    return f"{EXACT_FINGERPRINT_ALGORITHM}-{FINGERPRINT_VERSION}:{key_id}:{digest}"


def extract_image_features(
    source: ImageSource,
    *,
    expected_content_type: str | None = None,
    expected_width: int | None = None,
    expected_height: int | None = None,
) -> ImageFeatures:
    """生成 canonical RGB、256-bit dHash 和 64×36 RGB 缩略图。"""

    canonical = canonicalize_image(
        source,
        expected_content_type=expected_content_type,
        expected_width=expected_width,
        expected_height=expected_height,
    )
    with Image.frombytes(
        "RGB",
        (canonical.width, canonical.height),
        canonical.rgb_bytes,
    ) as rgb_image:
        with rgb_image.convert("L") as grayscale:
            with grayscale.resize(
                (DHASH_SIZE + 1, DHASH_SIZE),
                Image.Resampling.LANCZOS,
            ) as dhash_image:
                dhash_pixels = dhash_image.tobytes()

        dhash_value = 0
        row_width = DHASH_SIZE + 1
        for row in range(DHASH_SIZE):
            row_offset = row * row_width
            for column in range(DHASH_SIZE):
                dhash_value <<= 1
                if (
                    dhash_pixels[row_offset + column]
                    > dhash_pixels[row_offset + column + 1]
                ):
                    dhash_value |= 1

        with rgb_image.resize(
            (COMPARE_WIDTH, COMPARE_HEIGHT),
            Image.Resampling.LANCZOS,
        ) as thumbnail:
            thumbnail_rgb = thumbnail.tobytes()

    dhash_hex = f"{dhash_value:0{_DIGEST_HEX_LENGTH}x}"
    return ImageFeatures(
        canonical=canonical,
        dhash_fingerprint=(
            f"{PERCEPTUAL_FINGERPRINT_ALGORITHM}-{FINGERPRINT_VERSION}:{dhash_hex}"
        ),
        thumbnail_rgb=thumbnail_rgb,
    )


def parse_fingerprint(value: object) -> ParsedFingerprint | None:
    """安全解析已知指纹格式；非法输入返回 ``None``。"""

    if not isinstance(value, str):
        return None

    exact_match = _EXACT_FINGERPRINT_PATTERN.fullmatch(value)
    if exact_match is not None:
        return ParsedFingerprint(
            algorithm=exact_match.group("algorithm"),
            version=exact_match.group("version"),
            key_id=exact_match.group("key_id"),
            digest_hex=exact_match.group("digest"),
        )

    perceptual_match = _PERCEPTUAL_FINGERPRINT_PATTERN.fullmatch(value)
    if perceptual_match is not None:
        return ParsedFingerprint(
            algorithm=perceptual_match.group("algorithm"),
            version=perceptual_match.group("version"),
            digest_hex=perceptual_match.group("digest"),
        )
    return None


def fingerprints_compatible(left: object, right: object) -> bool:
    """判断两枚指纹是否可由当前实现安全比较。"""

    parsed_left = parse_fingerprint(left)
    parsed_right = parse_fingerprint(right)
    if parsed_left is None or parsed_right is None:
        return False
    if (
        parsed_left.algorithm != parsed_right.algorithm
        or parsed_left.version != FINGERPRINT_VERSION
        or parsed_right.version != FINGERPRINT_VERSION
    ):
        return False
    if parsed_left.algorithm == EXACT_FINGERPRINT_ALGORITHM:
        return parsed_left.key_id == parsed_right.key_id
    return parsed_left.algorithm == PERCEPTUAL_FINGERPRINT_ALGORITHM


def exact_fingerprints_equal(left: object, right: object) -> bool:
    """仅在 exact 指纹版本及密钥 ID 兼容时执行常量时间比较。"""

    parsed_left = parse_fingerprint(left)
    parsed_right = parse_fingerprint(right)
    if (
        parsed_left is None
        or parsed_right is None
        or parsed_left.algorithm != EXACT_FINGERPRINT_ALGORITHM
        or parsed_right.algorithm != EXACT_FINGERPRINT_ALGORITHM
        or not fingerprints_compatible(left, right)
    ):
        return False
    return hmac.compare_digest(parsed_left.digest_hex, parsed_right.digest_hex)


def dhash_similarity(left: object, right: object) -> float | None:
    """返回兼容 dHash 的汉明相似度；不兼容或非法时返回 ``None``。"""

    parsed_left = parse_fingerprint(left)
    parsed_right = parse_fingerprint(right)
    if (
        parsed_left is None
        or parsed_right is None
        or parsed_left.algorithm != PERCEPTUAL_FINGERPRINT_ALGORITHM
        or parsed_right.algorithm != PERCEPTUAL_FINGERPRINT_ALGORITHM
        or not fingerprints_compatible(left, right)
    ):
        return None

    different_bits = (
        int(parsed_left.digest_hex, 16) ^ int(parsed_right.digest_hex, 16)
    ).bit_count()
    return 1.0 - (different_bits / DHASH_BITS)


def changed_pixel_ratio(
    previous_thumbnail_rgb: bytes | bytearray | memoryview,
    current_thumbnail_rgb: bytes | bytearray | memoryview,
    *,
    pixel_delta_threshold: int = PIXEL_DELTA_THRESHOLD,
) -> float:
    """计算 RGB 像素中至少一个通道达到差异阈值的比例。"""

    previous = bytes(previous_thumbnail_rgb)
    current = bytes(current_thumbnail_rgb)
    if not previous or len(previous) != len(current) or len(previous) % 3 != 0:
        raise ValueError(
            "RGB thumbnails must have equal, non-empty, three-channel byte lengths"
        )
    if not 1 <= pixel_delta_threshold <= 255:
        raise ValueError("pixel_delta_threshold must be between 1 and 255")

    changed_pixels = 0
    for offset in range(0, len(previous), 3):
        if any(
            abs(previous[offset + channel] - current[offset + channel])
            >= pixel_delta_threshold
            for channel in range(3)
        ):
            changed_pixels += 1
    return changed_pixels / (len(previous) // 3)


def extract_grid_luma(
    canonical: CanonicalRGBImage,
    *,
    max_width: int = GRID_DIFF_MAX_WIDTH,
    max_height: int = GRID_DIFF_MAX_HEIGHT,
) -> tuple[int, int, bytes]:
    """按原始纵横比缩放至不超过 ``max_width×max_height`` 并转为亮度矩阵。"""

    scale = min(1.0, max_width / max(1, canonical.width), max_height / max(1, canonical.height))
    target_width = max(1, round(canonical.width * scale))
    target_height = max(1, round(canonical.height * scale))
    with Image.frombytes(
        "RGB",
        (canonical.width, canonical.height),
        canonical.rgb_bytes,
    ) as rgb_image:
        with rgb_image.resize(
            (target_width, target_height),
            Image.Resampling.LANCZOS,
        ) as resized:
            rgb_bytes = resized.tobytes()

    luma = bytearray(target_width * target_height)
    for index in range(target_width * target_height):
        offset = index * 3
        r = rgb_bytes[offset]
        g = rgb_bytes[offset + 1]
        b = rgb_bytes[offset + 2]
        luma[index] = round(0.299 * r + 0.587 * g + 0.114 * b)
    return target_width, target_height, bytes(luma)


def grid_block_diff(
    previous_luma: bytes | bytearray | memoryview,
    current_luma: bytes | bytearray | memoryview,
    width: int,
    height: int,
    *,
    grid_cols: int = GRID_DIFF_COLS,
    grid_rows: int = GRID_DIFF_ROWS,
    luma_delta_threshold: int = GRID_LUMA_DELTA_THRESHOLD,
) -> GridBlockDiffResult:
    """与端侧同源的 8×6 网格局部突变与全屏亮度变化统计。"""

    prev = bytes(previous_luma)
    curr = bytes(current_luma)
    pixel_count = width * height
    if width <= 0 or height <= 0 or len(prev) != pixel_count or len(curr) != pixel_count:
        raise ValueError("Luma buffers must match width * height")
    if not 1 <= luma_delta_threshold <= 255:
        raise ValueError("luma_delta_threshold must be between 1 and 255")

    cols = max(1, min(grid_cols, width))
    rows = max(1, min(grid_rows, height))
    block_totals = [0] * (cols * rows)
    block_changed = [0] * (cols * rows)
    total_changed = 0

    for y in range(height):
        grid_row = min(rows - 1, (y * rows) // height)
        row_offset = y * width
        block_row_offset = grid_row * cols
        for x in range(width):
            grid_col = min(cols - 1, (x * cols) // width)
            block_index = block_row_offset + grid_col
            block_totals[block_index] += 1
            pixel_index = row_offset + x
            if abs(prev[pixel_index] - curr[pixel_index]) >= luma_delta_threshold:
                block_changed[block_index] += 1
                total_changed += 1

    ratios: list[float] = []
    max_block_ratio = 0.0
    active_blocks = 0
    for total, changed in zip(block_totals, block_changed, strict=True):
        ratio = changed / total if total > 0 else 0.0
        ratios.append(ratio)
        if ratio > max_block_ratio:
            max_block_ratio = ratio
        if changed > 0:
            active_blocks += 1

    return GridBlockDiffResult(
        changed_pixel_ratio=total_changed / pixel_count,
        max_block_changed_ratio=max_block_ratio,
        active_block_count=active_blocks,
        block_ratios=tuple(ratios),
    )


def classify_grid_change(
    hash_similarity: float | None,
    grid_diff: GridBlockDiffResult,
    *,
    exact_equal: bool = False,
    unchanged_hash_similarity: float = UNCHANGED_HASH_SIMILARITY,
    unchanged_changed_pixel_ratio: float = UNCHANGED_CHANGED_PIXEL_RATIO,
    minor_hash_similarity: float = MINOR_HASH_SIMILARITY,
    minor_changed_pixel_ratio: float = MINOR_CHANGED_PIXEL_RATIO,
    local_major_block_ratio: float = LOCAL_MAJOR_BLOCK_CHANGED_RATIO,
    jitter_max_blocks: int = JITTER_MAX_BLOCKS,
    jitter_max_global_ratio: float = JITTER_MAX_GLOBAL_RATIO,
) -> LocalChangeLevel:
    """结合 8×6 网格局部突变与单格抖动抑制的本地分级规则。"""

    if exact_equal:
        return "unchanged"
    if hash_similarity is None:
        return "candidate_major"
    if grid_diff.max_block_changed_ratio >= local_major_block_ratio:
        return "candidate_major"
    if (
        grid_diff.active_block_count <= jitter_max_blocks
        and grid_diff.changed_pixel_ratio < jitter_max_global_ratio
    ):
        return "unchanged"
    if (
        hash_similarity >= unchanged_hash_similarity
        and grid_diff.changed_pixel_ratio <= unchanged_changed_pixel_ratio
    ):
        return "unchanged"
    if (
        hash_similarity >= minor_hash_similarity
        and grid_diff.changed_pixel_ratio <= minor_changed_pixel_ratio
    ):
        return "minor"
    return "candidate_major"


def classify_change(
    hash_similarity: float | None,
    pixel_change_ratio: float | None,
) -> LocalChangeLevel:
    """按固定的双指标阈值给出本地候选等级。

    任一指标缺失时保守返回 ``candidate_major``，调用方不得仅凭 dHash 在
    参考原图缺失时判定画面未变化。
    """

    if hash_similarity is None or pixel_change_ratio is None:
        return "candidate_major"
    _validate_unit_interval(hash_similarity, field_name="hash_similarity")
    _validate_unit_interval(pixel_change_ratio, field_name="pixel_change_ratio")

    if (
        hash_similarity >= UNCHANGED_HASH_SIMILARITY
        and pixel_change_ratio <= UNCHANGED_CHANGED_PIXEL_RATIO
    ):
        return "unchanged"
    if (
        hash_similarity >= MINOR_HASH_SIMILARITY
        and pixel_change_ratio <= MINOR_CHANGED_PIXEL_RATIO
    ):
        return "minor"
    return "candidate_major"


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
    # APNG 可通过畸形 acTL 触发 Pillow 降级为静态 PNG；容器声明本身即拒绝，
    # 避免本地门禁与下游视觉服务使用不同解码器时看到不同帧。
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


def _validate_unit_interval(value: float, *, field_name: str) -> None:
    if isinstance(value, bool) or not isfinite(value) or not 0.0 <= value <= 1.0:
        raise ValueError(f"{field_name} must be a finite number between 0 and 1")


__all__ = [
    "COMPARE_HEIGHT",
    "COMPARE_WIDTH",
    "CanonicalRGBImage",
    "DHASH_BITS",
    "DHASH_SIZE",
    "EXACT_FINGERPRINT_ALGORITHM",
    "FINGERPRINT_VERSION",
    "GRID_DIFF_COLS",
    "GRID_DIFF_MAX_HEIGHT",
    "GRID_DIFF_MAX_WIDTH",
    "GRID_DIFF_ROWS",
    "GRID_LUMA_DELTA_THRESHOLD",
    "GridBlockDiffResult",
    "ImageFeatures",
    "JITTER_MAX_BLOCKS",
    "JITTER_MAX_GLOBAL_RATIO",
    "LOCAL_MAJOR_BLOCK_CHANGED_RATIO",
    "LocalChangeLevel",
    "MINOR_CHANGED_PIXEL_RATIO",
    "MINOR_HASH_SIMILARITY",
    "PERCEPTUAL_FINGERPRINT_ALGORITHM",
    "PIXEL_DELTA_THRESHOLD",
    "ParsedFingerprint",
    "SCREEN_OBSERVATION_MAX_HEIGHT",
    "SCREEN_OBSERVATION_MAX_PIXELS",
    "SCREEN_OBSERVATION_MAX_WIDTH",
    "ScreenObservationImageError",
    "UNCHANGED_CHANGED_PIXEL_RATIO",
    "UNCHANGED_HASH_SIMILARITY",
    "canonicalize_image",
    "changed_pixel_ratio",
    "classify_change",
    "classify_grid_change",
    "create_exact_fingerprint",
    "dhash_similarity",
    "exact_fingerprints_equal",
    "extract_grid_luma",
    "extract_image_features",
    "fingerprints_compatible",
    "grid_block_diff",
    "parse_fingerprint",
]
