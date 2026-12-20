"""截图上传输入的应用层校验规则。"""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID

from app.core.errors import ValidationError
from app.screen_observation.contracts import ScreenObservationUploadSource
from app.screen_observation.domain.image_validation import (
    SCREEN_OBSERVATION_MAX_HEIGHT,
    SCREEN_OBSERVATION_MAX_PIXELS,
    SCREEN_OBSERVATION_MAX_WIDTH,
)


SCREEN_OBSERVATION_MAX_BYTES = 8 * 1024 * 1024


async def read_limited_screen_observation(
    file: ScreenObservationUploadSource,
    *,
    max_bytes: int,
) -> bytes:
    """读取上传截图内容，并保持既有大小限制语义。"""
    if max_bytes <= 0:
        raise ValidationError("屏幕截图大小限制配置无效", code="INVALID_SCREEN_OBSERVATION_LIMIT")

    content = await file.read(max_bytes + 1)
    if not content:
        raise ValidationError("屏幕截图不能为空", code="EMPTY_SCREEN_OBSERVATION_FILE")
    if len(content) > max_bytes:
        raise ValidationError(
            f"屏幕截图不能超过 {_format_byte_limit(max_bytes)}",
            code="SCREEN_OBSERVATION_TOO_LARGE",
        )
    return content


def _format_byte_limit(max_bytes: int) -> str:
    if max_bytes >= 1024 * 1024 and max_bytes % (1024 * 1024) == 0:
        return f"{max_bytes // (1024 * 1024)}MB"
    if max_bytes >= 1024 and max_bytes % 1024 == 0:
        return f"{max_bytes // 1024}KB"
    return f"{max_bytes}B"


def validate_captured_at(value: datetime | None) -> datetime:
    """校验截图采集时间并转换为 UTC。"""
    if value is None:
        raise ValidationError("屏幕截图 captured_at 不能为空", code="SCREEN_OBSERVATION_METADATA_REQUIRED")
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def validate_dimension(value: int | None, field_name: str) -> int:
    """校验截图宽高必须为正整数。"""
    if value is None:
        raise ValidationError(f"屏幕截图 {field_name} 不能为空", code="SCREEN_OBSERVATION_METADATA_REQUIRED")
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise ValidationError(f"屏幕截图 {field_name} 必须大于 0", code="SCREEN_OBSERVATION_METADATA_INVALID")
    return value


def validate_dimensions(width: int | None, height: int | None) -> tuple[int, int]:
    """校验声明尺寸并在图片解码前拒绝明显超限输入。"""

    safe_width = validate_dimension(width, "width")
    safe_height = validate_dimension(height, "height")
    if (
        safe_width > SCREEN_OBSERVATION_MAX_WIDTH
        or safe_height > SCREEN_OBSERVATION_MAX_HEIGHT
        or safe_width * safe_height > SCREEN_OBSERVATION_MAX_PIXELS
    ):
        raise ValidationError(
            "屏幕截图尺寸超过安全限制",
            code="SCREEN_OBSERVATION_IMAGE_LIMIT_EXCEEDED",
        )
    return safe_width, safe_height


def validate_source_name(value: str | None) -> str:
    """校验截图来源名称并裁剪首尾空白。"""
    if value is None:
        raise ValidationError("屏幕截图 source_name 不能为空", code="SCREEN_OBSERVATION_METADATA_REQUIRED")
    normalized = value.strip()
    if not normalized:
        raise ValidationError("屏幕截图 source_name 不能为空", code="SCREEN_OBSERVATION_METADATA_REQUIRED")
    if len(normalized) > 120:
        raise ValidationError(
            "屏幕截图 source_name 不能超过 120 个字符",
            code="SCREEN_OBSERVATION_METADATA_INVALID",
        )
    return normalized


def validate_capture_session_id(value: str | None) -> str | None:
    """允许旧客户端缺省；新客户端统一为规范小写 UUID，避免逻辑会话分裂。"""
    if value is None:
        return None
    normalized = value.strip()
    try:
        return str(UUID(normalized))
    except (ValueError, AttributeError):
        raise ValidationError(
            "屏幕截图 capture_session_id 格式无效",
            code="SCREEN_OBSERVATION_CAPTURE_SESSION_INVALID",
        ) from None
