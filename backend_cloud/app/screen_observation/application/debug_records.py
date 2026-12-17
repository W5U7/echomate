"""屏幕观察分析记录的应用用例边界。"""

from __future__ import annotations

from datetime import datetime
from dataclasses import dataclass
from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ConflictError, NotFoundError
from app.models.screen_observation_debug import ScreenObservationDebugRecord
from app.screen_observation.contracts import ScreenObservationDebugSource
from app.screen_observation.infrastructure.debug_record_repository import (
    cancel_uploaded_screen_observation_debug_record as _cancel_uploaded_screen_observation_debug_record,
    claim_screen_observation_debug_record as _claim_screen_observation_debug_record,
    complete_direct_screen_observation_debug_record as _complete_direct_screen_observation_debug_record,
    complete_screen_observation_debug_record as _complete_screen_observation_debug_record,
    create_direct_screen_observation_debug_record as _create_direct_screen_observation_debug_record,
    create_screen_observation_debug_record as _create_screen_observation_debug_record,
    fail_direct_screen_observation_debug_record as _fail_direct_screen_observation_debug_record,
    fail_screen_observation_debug_record as _fail_screen_observation_debug_record,
    get_active_screen_observation_session_analysis as _get_active_screen_observation_session_analysis,
    get_owned_screen_observation_debug_record_for_update as _get_owned_screen_observation_debug_record_for_update,
    get_previous_successful_screen_observation as _get_previous_successful_screen_observation,
    get_screen_observation_debug_record_by_observation_id as _get_screen_observation_debug_record_by_observation_id,
    get_screen_observation_reference_record as _get_screen_observation_reference_record,
    get_screen_observation_session_blocker as _get_screen_observation_session_blocker,
    get_successful_screen_observation_in_session as _get_successful_screen_observation_in_session,
    list_screen_observation_debug_records as _list_screen_observation_debug_records,
    recover_stale_screen_observation_session_records as _recover_stale_screen_observation_session_records,
    renew_screen_observation_debug_claim as _renew_screen_observation_debug_claim,
)


@dataclass(frozen=True, slots=True)
class ScreenObservationAnalysisClaim:
    """一次分析执行权；replayed=True 表示直接返回已落库成功结果。"""

    record: ScreenObservationDebugRecord
    analysis_token: str | None
    replayed: bool
    reference_record: ScreenObservationDebugRecord | None = None
    semantic_anchor_record: ScreenObservationDebugRecord | None = None


_DELETABLE_IMAGE_STATUSES = frozenset(("success", "failed", "superseded"))


async def create_screen_observation_analysis(
    db: AsyncSession,
    *,
    trace_id: str | None,
    user_id: int,
    character_id: int,
    conversation_id: int,
    observation: ScreenObservationDebugSource,
    capture_session_id: str | None,
    model_name: str,
    base_url: str,
    request_json: dict[str, object] | None = None,
    response_json: dict[str, object] | None = None,
    raw_text: str = "",
    parsed_json: dict[str, object] | None = None,
    summary: str | None = None,
    activity: str | None = None,
    confidence: int | None = None,
    suggested_topic: str | None = None,
    status: str = "uploaded",
    error_code: str | None = None,
    error_message: str | None = None,
    latency_ms: int | None = None,
) -> ScreenObservationDebugRecord:
    """为已上传截图创建可继续分析的应用记录。"""
    return await _create_screen_observation_debug_record(
        db,
        trace_id=trace_id,
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation_id,
        observation=observation,
        capture_session_id=capture_session_id,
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
        status=status,
        error_code=error_code,
        error_message=error_message,
        latency_ms=latency_ms,
    )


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


async def begin_screen_observation_analysis(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    observation_id: str,
    trace_id: str,
    model_name: str,
    base_url: str,
) -> ScreenObservationAnalysisClaim:
    """在角色锁保护的短事务内获取分析租约，并维护 capture session 顺序。"""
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
    if record.status == "success":
        return ScreenObservationAnalysisClaim(record=record, analysis_token=None, replayed=True)
    if record.status not in {"uploaded", "analyzing"}:
        raise ConflictError(
            "Screen observation is not waiting for analysis",
            code="SCREEN_OBSERVATION_ANALYSIS_NOT_ALLOWED",
            details={"status": record.status},
        )

    if record.capture_session_id is not None:
        await _recover_stale_screen_observation_session_records(
            db,
            user_id=user_id,
            character_id=character_id,
            capture_session_id=record.capture_session_id,
            current_record_id=record.id,
        )
        blocker = await _get_screen_observation_session_blocker(
            db,
            user_id=user_id,
            character_id=character_id,
            capture_session_id=record.capture_session_id,
            current_record_id=record.id,
        )
        if blocker is not None:
            raise ConflictError(
                "An earlier screen observation is still being processed",
                code="SCREEN_OBSERVATION_SEQUENCE_BUSY",
                details={
                    "blocking_observation_id": blocker.observation_id,
                    "blocking_status": blocker.status,
                    "retry_after_seconds": 2,
                },
            )

    reference_record: ScreenObservationDebugRecord | None = None
    semantic_anchor_record: ScreenObservationDebugRecord | None = None
    if record.capture_session_id is not None:
        reference_record = await _get_previous_successful_screen_observation(
            db,
            user_id=user_id,
            character_id=character_id,
            capture_session_id=record.capture_session_id,
            before_id=record.id,
        )
        anchor_id = (
            reference_record.semantic_anchor_observation_id
            if reference_record is not None
            else None
        )
        if anchor_id:
            semantic_anchor_record = await _get_successful_screen_observation_in_session(
                db,
                user_id=user_id,
                character_id=character_id,
                capture_session_id=record.capture_session_id,
                observation_id=anchor_id,
            )

    analysis_token = uuid4().hex
    claimed = await _claim_screen_observation_debug_record(
        db,
        record_id=record.id,
        user_id=user_id,
        character_id=character_id,
        trace_id=trace_id,
        model_name=model_name,
        base_url=base_url,
        analysis_token=analysis_token,
        reference_observation_id=(
            reference_record.observation_id if reference_record is not None else None
        ),
        semantic_anchor_observation_id=(
            semantic_anchor_record.observation_id
            if semantic_anchor_record is not None
            else None
        ),
    )
    if claimed is None:
        raise ConflictError(
            "Screen observation analysis is already in progress",
            code="SCREEN_OBSERVATION_ANALYSIS_IN_PROGRESS",
            details={"status": record.status, "retry_after_seconds": 2},
        )
    return ScreenObservationAnalysisClaim(
        record=claimed,
        analysis_token=analysis_token,
        replayed=False,
        reference_record=reference_record,
        semantic_anchor_record=semantic_anchor_record,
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


async def renew_screen_observation_analysis_claim(
    db: AsyncSession,
    *,
    record_id: int,
    user_id: int,
    character_id: int,
    analysis_token: str,
) -> bool:
    """在模型调用这个外部副作用前校验并刷新分析租约。"""
    return await _renew_screen_observation_debug_claim(
        db,
        record_id=record_id,
        user_id=user_id,
        character_id=character_id,
        analysis_token=analysis_token,
    )


async def complete_screen_observation_analysis(
    db: AsyncSession,
    *,
    record_id: int,
    user_id: int,
    character_id: int,
    analysis_token: str,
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
    exact_fingerprint: str,
    perceptual_fingerprint: str,
    reference_observation_id: str | None,
    comparison_anchor_observation_id: str | None,
    provider_reference_observation_id: str | None,
    semantic_anchor_observation_id: str,
    hash_similarity: float | None,
    changed_pixel_ratio: float | None,
    anchor_hash_similarity: float | None,
    anchor_changed_pixel_ratio: float | None,
    change_level: str,
    similar_streak: int,
    semantic_reuse_count: int,
    analysis_mode: str,
    change_summary: str | None,
    latency_ms: int,
) -> ScreenObservationDebugRecord | None:
    """以成功结果完成一次屏幕观察分析。"""
    return await _complete_screen_observation_debug_record(
        db,
        record_id=record_id,
        user_id=user_id,
        character_id=character_id,
        analysis_token=analysis_token,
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
        exact_fingerprint=exact_fingerprint,
        perceptual_fingerprint=perceptual_fingerprint,
        reference_observation_id=reference_observation_id,
        comparison_anchor_observation_id=comparison_anchor_observation_id,
        provider_reference_observation_id=provider_reference_observation_id,
        semantic_anchor_observation_id=semantic_anchor_observation_id,
        hash_similarity=hash_similarity,
        changed_pixel_ratio=changed_pixel_ratio,
        anchor_hash_similarity=anchor_hash_similarity,
        anchor_changed_pixel_ratio=anchor_changed_pixel_ratio,
        change_level=change_level,
        similar_streak=similar_streak,
        semantic_reuse_count=semantic_reuse_count,
        analysis_mode=analysis_mode,
        change_summary=change_summary,
        latency_ms=latency_ms,
    )


async def fail_screen_observation_analysis(
    db: AsyncSession,
    *,
    record_id: int,
    user_id: int,
    character_id: int,
    analysis_token: str,
    error_code: str,
    error_message: str,
    latency_ms: int,
) -> ScreenObservationDebugRecord | None:
    """以错误结果结束一次屏幕观察分析。"""
    return await _fail_screen_observation_debug_record(
        db,
        record_id=record_id,
        user_id=user_id,
        character_id=character_id,
        analysis_token=analysis_token,
        error_code=error_code,
        error_message=error_message,
        latency_ms=latency_ms,
    )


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
    "begin_screen_observation_analysis",
    "cancel_screen_observation_analysis",
    "complete_direct_screen_observation_analysis",
    "complete_screen_observation_analysis",
    "create_direct_screen_observation_analysis",
    "create_screen_observation_analysis",
    "fail_direct_screen_observation_analysis",
    "fail_screen_observation_analysis",
    "get_screen_observation_analysis",
    "get_screen_observation_prior_similar_streak",
    "list_screen_observation_analyses",
    "prepare_screen_observation_image_deletion",
    "renew_screen_observation_analysis_claim",
    "ScreenObservationAnalysisClaim",
)
