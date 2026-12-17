"""屏幕观察分析记录的应用用例边界。"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ConflictError, NotFoundError
from app.models.screen_observation_debug import ScreenObservationDebugRecord
from app.screen_observation.infrastructure.debug_record_repository import (
    cancel_uploaded_screen_observation_debug_record as _cancel_uploaded_screen_observation_debug_record,
    complete_direct_screen_observation_debug_record as _complete_direct_screen_observation_debug_record,
    create_direct_screen_observation_debug_record as _create_direct_screen_observation_debug_record,
    fail_direct_screen_observation_debug_record as _fail_direct_screen_observation_debug_record,
    get_active_screen_observation_session_analysis as _get_active_screen_observation_session_analysis,
    get_owned_screen_observation_debug_record_for_update as _get_owned_screen_observation_debug_record_for_update,
    get_screen_observation_debug_record_by_observation_id as _get_screen_observation_debug_record_by_observation_id,
    get_screen_observation_reference_record as _get_screen_observation_reference_record,
    list_screen_observation_debug_records as _list_screen_observation_debug_records,
)


_DELETABLE_IMAGE_STATUSES = frozenset(("success", "failed", "superseded"))


async def list_screen_observation_analyses(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    limit: int = 20,
    before_id: int | None = None,
) -> list[ScreenObservationDebugRecord]:
    """查询调试面板所需的最近屏幕观察分析。"""
    return await _list_screen_observation_debug_records(
        db,
        user_id=user_id,
        character_id=character_id,
        limit=limit,
        before_id=before_id,
    )


async def get_screen_observation_analysis(
    db: AsyncSession,
    *,
    user_id: int,
    observation_id: str,
) -> ScreenObservationDebugRecord | None:
    """按观察 ID 读取当前用户的屏幕观察分析。"""
    return await _get_screen_observation_debug_record_by_observation_id(
        db,
        user_id=user_id,
        observation_id=observation_id,
    )


async def get_screen_observation_prior_similar_streak(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    record: ScreenObservationDebugRecord | None,
) -> int:
    """从当前 major 记录已固定的直接前驱安全派生变化前连续相似次数。"""
    if (
        record is None
        or getattr(record, "user_id", None) != user_id
        or getattr(record, "character_id", None) != character_id
        or getattr(record, "status", None) != "success"
        or getattr(record, "change_level", None) != "major"
        or not getattr(record, "capture_session_id", None)
        or not getattr(record, "reference_observation_id", None)
    ):
        return 0
    reference = await _get_screen_observation_reference_record(
        db,
        user_id=user_id,
        character_id=character_id,
        capture_session_id=record.capture_session_id,
        observation_id=record.reference_observation_id,
        before_id=record.id,
    )
    return max(0, reference.similar_streak) if reference is not None else 0


async def prepare_screen_observation_image_deletion(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> ScreenObservationDebugRecord:
    """在角色锁内确认原图未被有效分析租约使用，并锁定删除目标。"""
    record = await _get_owned_screen_observation_debug_record_for_update(
        db,
        user_id=user_id,
        character_id=character_id,
        observation_id=observation_id,
    )
    if record is None:
        raise NotFoundError(
            "Screen observation debug record not found",
            code="SCREEN_OBSERVATION_DEBUG_NOT_FOUND",
        )
    if record.status not in _DELETABLE_IMAGE_STATUSES:
        raise ConflictError(
            "Screen observation image cannot be deleted while analysis is pending",
            code="SCREEN_OBSERVATION_IMAGE_DELETE_NOT_ALLOWED",
            details={"status": record.status},
        )
    if record.capture_session_id is not None:
        active = await _get_active_screen_observation_session_analysis(
            db,
            user_id=user_id,
            character_id=character_id,
            capture_session_id=record.capture_session_id,
        )
        if active is not None:
            raise ConflictError(
                "Screen observation image is in use by an active analysis",
                code="SCREEN_OBSERVATION_IMAGE_IN_USE",
                details={
                    "blocking_observation_id": active.observation_id,
                    "retry_after_seconds": 2,
                },
            )
    return record


async def cancel_screen_observation_analysis(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> ScreenObservationDebugRecord:
    """幂等取消一条尚未开始分析的上传记录。"""
    record = await _get_owned_screen_observation_debug_record_for_update(
        db,
        user_id=user_id,
        character_id=character_id,
        observation_id=observation_id,
    )
    if record is None:
        raise NotFoundError(
            "Screen observation debug record not found",
            code="SCREEN_OBSERVATION_DEBUG_NOT_FOUND",
        )
    if record.status == "superseded":
        return record
    if record.status != "uploaded":
        raise ConflictError(
            "Screen observation can no longer be cancelled",
            code="SCREEN_OBSERVATION_CANCEL_NOT_ALLOWED",
            details={"status": record.status},
        )
    cancelled = await _cancel_uploaded_screen_observation_debug_record(
        db,
        record_id=record.id,
        user_id=user_id,
        character_id=character_id,
    )
    if cancelled is None:
        raise ConflictError(
            "Screen observation can no longer be cancelled",
            code="SCREEN_OBSERVATION_CANCEL_NOT_ALLOWED",
            details={"status": record.status},
        )
    return cancelled


async def create_direct_screen_observation_analysis(
    db: AsyncSession,
    *,
    observation_id: str,
    trace_id: str | None,
    user_id: int,
    character_id: int,
    conversation_id: int,
    capture_session_id: str | None,
    file_url: str,
    content_type: str,
    size: int,
    width: int | None,
    height: int | None,
    source_name: str | None,
    app_name: str | None,
    captured_at: datetime,
    model_name: str,
    base_url: str,
    analysis_mode: str,
    perceptual_fingerprint: str | None = None,
    hash_similarity: float | None = None,
    changed_pixel_ratio: float | None = None,
    max_block_changed_ratio: float | None = None,
    local_suppressed_count: int = 0,
    reference_observation_id: str | None = None,
) -> ScreenObservationDebugRecord:
    return await _create_direct_screen_observation_debug_record(
        db,
        observation_id=observation_id,
        trace_id=trace_id,
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation_id,
        capture_session_id=capture_session_id,
        file_url=file_url,
        content_type=content_type,
        size=size,
        width=width,
        height=height,
        source_name=source_name,
        app_name=app_name,
        captured_at=captured_at,
        model_name=model_name,
        base_url=base_url,
        analysis_mode=analysis_mode,
        perceptual_fingerprint=perceptual_fingerprint,
        hash_similarity=hash_similarity,
        changed_pixel_ratio=changed_pixel_ratio,
        max_block_changed_ratio=max_block_changed_ratio,
        local_suppressed_count=local_suppressed_count,
        reference_observation_id=reference_observation_id,
    )


async def complete_direct_screen_observation_analysis(
    db: AsyncSession,
    *,
    observation_id: str,
    user_id: int,
    character_id: int,
    model_name: str,
    base_url: str,
    request_json: dict[str, object],
    response_json: dict[str, object],
    raw_text: str,
    parsed_json: dict[str, object] | None,
    summary: str | None,
    activity: str | None,
    confidence: int | None,
    suggested_topic: str | None,
    should_comment: bool,
    change_level: str | None,
    change_summary: str | None,
    action: str,
    visual_evidence: str | None,
    compact_text: str | None,
    topic_tag: str | None,
    app_category: str | None,
    analysis_mode: str,
    latency_ms: int,
) -> ScreenObservationDebugRecord | None:
    return await _complete_direct_screen_observation_debug_record(
        db,
        observation_id=observation_id,
        user_id=user_id,
        character_id=character_id,
        model_name=model_name,
        base_url=base_url,
        request_json=request_json,
        response_json=response_json,
        raw_text=raw_text,
        parsed_json=parsed_json,
        summary=summary,
        activity=activity,
        confidence=confidence,
        suggested_topic=suggested_topic,
        should_comment=should_comment,
        change_level=change_level,
        change_summary=change_summary,
        action=action,
        visual_evidence=visual_evidence,
        compact_text=compact_text,
        topic_tag=topic_tag,
        app_category=app_category,
        analysis_mode=analysis_mode,
        latency_ms=latency_ms,
    )


async def fail_direct_screen_observation_analysis(
    db: AsyncSession,
    *,
    observation_id: str,
    user_id: int,
    character_id: int,
    error_code: str,
    error_message: str,
    latency_ms: int,
) -> ScreenObservationDebugRecord | None:
    return await _fail_direct_screen_observation_debug_record(
        db,
        observation_id=observation_id,
        user_id=user_id,
        character_id=character_id,
        error_code=error_code,
        error_message=error_message,
        latency_ms=latency_ms,
    )


__all__ = (
    "cancel_screen_observation_analysis",
    "complete_direct_screen_observation_analysis",
    "create_direct_screen_observation_analysis",
    "fail_direct_screen_observation_analysis",
    "get_screen_observation_analysis",
    "get_screen_observation_prior_similar_streak",
    "list_screen_observation_analyses",
    "prepare_screen_observation_image_deletion",
)
