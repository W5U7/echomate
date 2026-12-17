"""屏幕观察调试记录的数据访问函数。"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.screen_observation_debug import ScreenObservationDebugRecord


async def list_screen_observation_debug_records(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    limit: int = 20,
    before_id: int | None = None,
) -> list[ScreenObservationDebugRecord]:
    """查询角色最近的屏幕观察调试记录。"""
    stmt = select(ScreenObservationDebugRecord).where(
        ScreenObservationDebugRecord.user_id == user_id,
        ScreenObservationDebugRecord.character_id == character_id,
    )
    if before_id is not None:
        stmt = stmt.where(ScreenObservationDebugRecord.id < before_id)
    stmt = stmt.order_by(
        ScreenObservationDebugRecord.created_at.desc(),
        ScreenObservationDebugRecord.id.desc(),
    ).limit(min(max(1, int(limit)), 100))
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def get_owned_screen_observation_debug_record_for_update(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> ScreenObservationDebugRecord | None:
    """锁定一条归属明确的观察记录，供短事务内推进状态机。"""
    stmt = (
        select(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.observation_id == observation_id,
        )
        .with_for_update()
        .limit(1)
    )
    return (await db.execute(stmt)).scalars().first()


async def get_active_screen_observation_session_analysis(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    capture_session_id: str,
) -> ScreenObservationDebugRecord | None:
    """返回同一捕获序列中仍持有有效发送租约的一条分析记录。"""
    stmt = (
        select(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.capture_session_id == capture_session_id,
            ScreenObservationDebugRecord.status == "analyzing",
            ScreenObservationDebugRecord.analysis_expires_at.is_not(None),
            ScreenObservationDebugRecord.analysis_expires_at > func.now(),
        )
        .order_by(ScreenObservationDebugRecord.id.asc())
        .limit(1)
    )
    return (await db.execute(stmt)).scalars().first()


async def cancel_uploaded_screen_observation_debug_record(
    db: AsyncSession,
    *,
    record_id: int,
    user_id: int,
    character_id: int,
) -> ScreenObservationDebugRecord | None:
    """把前端已取消且尚未开始分析的上传记录收敛为正常终态。"""
    stmt = (
        update(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.id == record_id,
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.status == "uploaded",
        )
        .values(
            status="superseded",
            should_comment=False,
            analysis_token=None,
            analysis_expires_at=None,
            error_code="SCREEN_OBSERVATION_SUPERSEDED",
            error_message="Screen observation was cancelled before analysis",
            updated_at=func.now(),
        )
        .returning(ScreenObservationDebugRecord)
    )
    return (await db.execute(stmt)).scalars().first()


async def get_screen_observation_debug_record_by_observation_id(
    db: AsyncSession,
    *,
    user_id: int,
    observation_id: str,
) -> ScreenObservationDebugRecord | None:
    """按观察 ID 查询当前用户的一条屏幕观察调试记录。"""
    stmt = (
        select(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.observation_id == observation_id,
        )
        .order_by(ScreenObservationDebugRecord.created_at.desc(), ScreenObservationDebugRecord.id.desc())
        .limit(1)
    )
    result = await db.execute(stmt)
    return result.scalars().first()


async def get_screen_observation_reference_record(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    capture_session_id: str,
    observation_id: str,
    before_id: int,
) -> ScreenObservationDebugRecord | None:
    """读取当前成功记录已固定的同会话前驱，供生成上下文派生使用。"""
    stmt = (
        select(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.capture_session_id == capture_session_id,
            ScreenObservationDebugRecord.observation_id == observation_id,
            ScreenObservationDebugRecord.id < before_id,
            ScreenObservationDebugRecord.status == "success",
        )
        .limit(1)
    )
    return (await db.execute(stmt)).scalars().first()


async def create_direct_screen_observation_debug_record(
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
    """创建 VLM-First 异步观察初始记录（无需租约状态机，生产环境零落盘）。"""
    row = ScreenObservationDebugRecord(
        observation_id=observation_id,
        capture_session_id=capture_session_id,
        trace_id=trace_id,
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation_id,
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
        request_json={},
        response_json={},
        raw_text="",
        parsed_json=None,
        perceptual_fingerprint=perceptual_fingerprint,
        reference_observation_id=reference_observation_id,
        hash_similarity=hash_similarity,
        changed_pixel_ratio=changed_pixel_ratio,
        max_block_changed_ratio=max_block_changed_ratio,
        local_suppressed_count=max(0, int(local_suppressed_count)),
        analysis_mode=analysis_mode,
        status="processing",
    )
    db.add(row)
    await db.flush()
    return row


async def complete_direct_screen_observation_debug_record(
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
    """原子写入 VLM-First 观察成功终态。"""
    stmt = (
        update(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.observation_id == observation_id,
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
        )
        .values(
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
            status="success",
            error_code=None,
            error_message=None,
            latency_ms=max(0, int(latency_ms)),
            updated_at=func.now(),
        )
        .returning(ScreenObservationDebugRecord)
    )
    return (await db.execute(stmt)).scalars().first()


async def fail_direct_screen_observation_debug_record(
    db: AsyncSession,
    *,
    observation_id: str,
    user_id: int,
    character_id: int,
    error_code: str,
    error_message: str,
    latency_ms: int,
) -> ScreenObservationDebugRecord | None:
    """原子写入 VLM-First 观察失败终态。"""
    stmt = (
        update(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.observation_id == observation_id,
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
        )
        .values(
            status="failed",
            should_comment=False,
            error_code=error_code[:64],
            error_message=error_message[:500],
            latency_ms=max(0, int(latency_ms)),
            updated_at=func.now(),
        )
        .returning(ScreenObservationDebugRecord)
    )
    return (await db.execute(stmt)).scalars().first()
