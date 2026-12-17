"""屏幕截图上传、读取与可用状态应用用例。"""

from __future__ import annotations

from pathlib import Path

from app.core.errors import NotFoundError, ValidationError
from app.screen_observation.application.validation import (
    SCREEN_OBSERVATION_MAX_BYTES,
    read_limited_screen_observation,
    validate_dimensions,
)
from app.screen_observation.application.image_processing import (
    run_screen_observation_image_task,
)
from app.screen_observation.contracts import (
    LoadedScreenObservation,
    ScreenObservationImageState,
    ScreenObservationStorageGateway,
    ScreenObservationUploadSource,
    ValidatedScreenImageBytes,
)
from app.screen_observation.domain.image import (
    SCREEN_OBSERVATION_CONTENT_TYPES,
    detect_screen_observation_image_type,
)
from app.screen_observation.domain.image_similarity import (
    ScreenObservationImageError,
    canonicalize_image,
)


async def validate_screen_observation_bytes(
    *,
    file: ScreenObservationUploadSource,
    width: int | None = None,
    height: int | None = None,
    max_bytes: int = SCREEN_OBSERVATION_MAX_BYTES,
) -> ValidatedScreenImageBytes:
    """在受限线程池内做纯内存图片安全解码校验，绝不落盘。"""
    content_type = (file.content_type or "").lower().strip()
    if content_type and content_type not in SCREEN_OBSERVATION_CONTENT_TYPES:
        raise ValidationError(
            "屏幕截图仅支持 jpg、png 或 webp",
            code="INVALID_SCREEN_OBSERVATION_TYPE",
        )

    content = await read_limited_screen_observation(file, max_bytes=max_bytes)
    detected = detect_screen_observation_image_type(content)
    if detected is None:
        raise ValidationError("屏幕截图文件格式无效", code="INVALID_SCREEN_OBSERVATION_TYPE")

    detected_content_type, extension = detected
    if content_type and content_type != detected_content_type:
        raise ValidationError(
            "屏幕截图文件格式与 Content-Type 不一致",
            code="SCREEN_OBSERVATION_TYPE_MISMATCH",
        )

    safe_width: int | None = None
    safe_height: int | None = None
    if width is not None or height is not None:
        safe_width, safe_height = validate_dimensions(width, height)
    try:
        canonical = await run_screen_observation_image_task(
            canonicalize_image,
            content,
            expected_content_type=detected_content_type,
            expected_width=safe_width,
            expected_height=safe_height,
        )
    except ScreenObservationImageError as exc:
        raise _upload_validation_error(exc) from None

    return ValidatedScreenImageBytes(
        content=content,
        content_type=detected_content_type,
        extension=extension,
        size=len(content),
        width=canonical.width,
        height=canonical.height,
    )


def load_screen_observation(
    *,
    storage: ScreenObservationStorageGateway,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> LoadedScreenObservation:
    """读取一张归属于用户和角色的截图。"""
    return storage.load(
        user_id=user_id,
        character_id=character_id,
        observation_id=observation_id,
    )


def delete_screen_observation_image(
    *,
    storage: ScreenObservationStorageGateway,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> bool:
    """按归属删除一张截图原图及其 sidecar metadata。"""
    return storage.delete(
        user_id=user_id,
        character_id=character_id,
        observation_id=observation_id,
    )


def resolve_screen_observation_image_state(
    *,
    storage: ScreenObservationStorageGateway,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> ScreenObservationImageState:
    """返回截图原图当前是否仍然可访问。"""
    try:
        observation = storage.load(
            user_id=user_id,
            character_id=character_id,
            observation_id=observation_id,
        )
    except (NotFoundError, ValidationError):
        return ScreenObservationImageState(available=False, file_url=None)

    return ScreenObservationImageState(
        available=True,
        file_url=_public_upload_url(observation.storage_key),
    )


def _public_upload_url(storage_key: str) -> str:
    observation_id = Path(storage_key).stem
    return f"/api/debug/screen-observations/{observation_id}/image"


def _upload_validation_error(exc: ScreenObservationImageError) -> ValidationError:
    if exc.reason == "limit_exceeded":
        return ValidationError(
            "屏幕截图尺寸超过安全限制",
            code="SCREEN_OBSERVATION_IMAGE_LIMIT_EXCEEDED",
        )
    if exc.reason == "dimension_mismatch":
        return ValidationError(
            "屏幕截图声明尺寸与实际尺寸不一致",
            code="SCREEN_OBSERVATION_IMAGE_DIMENSION_MISMATCH",
        )
    if exc.reason == "multiframe_unsupported":
        return ValidationError(
            "屏幕截图不支持动画或多帧图片",
            code="SCREEN_OBSERVATION_MULTIFRAME_UNSUPPORTED",
        )
    if exc.reason == "type_mismatch":
        return ValidationError(
            "屏幕截图文件格式不一致",
            code="SCREEN_OBSERVATION_TYPE_MISMATCH",
        )
    return ValidationError(
        "屏幕截图文件无法安全解码",
        code="INVALID_SCREEN_OBSERVATION_IMAGE",
    )
