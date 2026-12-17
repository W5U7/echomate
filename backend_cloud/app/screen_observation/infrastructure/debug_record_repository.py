"""屏幕观察调试记录的数据访问函数。"""

from __future__ import annotations

from sqlalchemy import and_, func, or_, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.screen_observation_debug import ScreenObservationDebugRecord
from app.screen_observation.contracts import ScreenObservationDebugSource


async def create_screen_observation_debug_record(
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
    """为已持久化的截图写入一条可继续更新的记录。"""
    row = ScreenObservationDebugRecord(
        trace_id=trace_id,
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation_id,
        observation_id=observation.observation_id,
        capture_session_id=capture_session_id,
        file_url=observation.file_url,
        content_type=observation.content_type,
        size=observation.size,
        width=observation.width,
        height=observation.height,
        source_name=observation.source_name,
        captured_at=observation.captured_at,
        model_name=model_name,
        base_url=base_url,
        request_json=request_json or {},
        response_json=response_json or {},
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
    db.add(row)
    await db.flush()
    return row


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


async def recover_stale_screen_observation_session_records(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    capture_session_id: str,
    current_record_id: int,
) -> tuple[int, ...]:
    """在角色锁内回收会阻塞连续序列的过期 uploaded/analyzing 记录。"""
    recovered_ids: list[int] = []
    expired_analysis = (
        update(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.capture_session_id == capture_session_id,
            ScreenObservationDebugRecord.id != current_record_id,
            ScreenObservationDebugRecord.status == "analyzing",
            or_(
                ScreenObservationDebugRecord.analysis_expires_at.is_(None),
                ScreenObservationDebugRecord.analysis_expires_at <= func.now(),
            ),
        )
        .values(
            status="failed",
            should_comment=False,
            analysis_token=None,
            analysis_expires_at=None,
            error_code="SCREEN_OBSERVATION_ANALYSIS_LEASE_EXPIRED",
            error_message="Previous screen observation analysis lease expired",
            updated_at=func.now(),
        )
        .returning(ScreenObservationDebugRecord.id)
    )
    recovered_ids.extend((await db.execute(expired_analysis)).scalars().all())

    abandoned_uploads = (
        update(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.capture_session_id == capture_session_id,
            ScreenObservationDebugRecord.id < current_record_id,
            ScreenObservationDebugRecord.status == "uploaded",
            ScreenObservationDebugRecord.created_at <= func.now() - text("INTERVAL '5 minutes'"),
        )
        .values(
            status="failed",
            should_comment=False,
            analysis_token=None,
            analysis_expires_at=None,
            error_code="SCREEN_OBSERVATION_UPLOAD_ABANDONED",
            error_message="Previous screen observation upload was abandoned",
            updated_at=func.now(),
        )
        .returning(ScreenObservationDebugRecord.id)
    )
    recovered_ids.extend((await db.execute(abandoned_uploads)).scalars().all())
    return tuple(recovered_ids)


async def get_screen_observation_session_blocker(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    capture_session_id: str,
    current_record_id: int,
) -> ScreenObservationDebugRecord | None:
    """返回同一序列中尚未终态化、会破坏顺序的一条记录。"""
    stmt = (
        select(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.capture_session_id == capture_session_id,
            ScreenObservationDebugRecord.id != current_record_id,
            or_(
                and_(
                    ScreenObservationDebugRecord.id < current_record_id,
                    ScreenObservationDebugRecord.status == "uploaded",
                ),
                ScreenObservationDebugRecord.status == "analyzing",
            ),
        )
        .order_by(ScreenObservationDebugRecord.id.asc())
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


async def get_previous_successful_screen_observation(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    capture_session_id: str,
    before_id: int,
) -> ScreenObservationDebugRecord | None:
    """读取同一捕获序列中最近的成功前驱，不跳过缺少指纹的记录。"""
    stmt = (
        select(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.capture_session_id == capture_session_id,
            ScreenObservationDebugRecord.id < before_id,
            ScreenObservationDebugRecord.status == "success",
        )
        .order_by(ScreenObservationDebugRecord.id.desc())
        .limit(1)
    )
    return (await db.execute(stmt)).scalars().first()


async def get_successful_screen_observation_in_session(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    capture_session_id: str,
    observation_id: str,
) -> ScreenObservationDebugRecord | None:
    """按固定 ID 读取同一序列内的成功语义锚点。"""
    stmt = (
        select(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.capture_session_id == capture_session_id,
            ScreenObservationDebugRecord.observation_id == observation_id,
            ScreenObservationDebugRecord.status == "success",
        )
        .limit(1)
    )
    return (await db.execute(stmt)).scalars().first()


async def claim_screen_observation_debug_record(
    db: AsyncSession,
    *,
    record_id: int,
    user_id: int,
    character_id: int,
    trace_id: str,
    model_name: str,
    base_url: str,
    analysis_token: str,
    reference_observation_id: str | None,
    semantic_anchor_observation_id: str | None,
) -> ScreenObservationDebugRecord | None:
    """用单条 CAS 获取 uploaded 或已过期 analyzing 记录的执行权。"""
    stmt = (
        update(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.id == record_id,
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            or_(
                ScreenObservationDebugRecord.status == "uploaded",
                and_(
                    ScreenObservationDebugRecord.status == "analyzing",
                    or_(
                        ScreenObservationDebugRecord.analysis_expires_at.is_(None),
                        ScreenObservationDebugRecord.analysis_expires_at <= func.now(),
                    ),
                ),
            ),
        )
        .values(
            trace_id=trace_id,
            model_name=model_name,
            base_url=base_url,
            status="analyzing",
            should_comment=None,
            reference_observation_id=reference_observation_id,
            semantic_anchor_observation_id=semantic_anchor_observation_id,
            analysis_token=analysis_token,
            analysis_expires_at=func.now() + text("INTERVAL '2 minutes'"),
            error_code=None,
            error_message=None,
            updated_at=func.now(),
        )
        .returning(ScreenObservationDebugRecord)
    )
    return (await db.execute(stmt)).scalars().first()


async def renew_screen_observation_debug_claim(
    db: AsyncSession,
    *,
    record_id: int,
    user_id: int,
    character_id: int,
    analysis_token: str,
) -> bool:
    """在外部模型调用前校验 fencing token，并刷新一次短租约。"""
    stmt = (
        update(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.id == record_id,
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.status == "analyzing",
            ScreenObservationDebugRecord.analysis_token == analysis_token,
            ScreenObservationDebugRecord.analysis_expires_at > func.now(),
        )
        .values(
            analysis_expires_at=func.now() + text("INTERVAL '2 minutes'"),
            updated_at=func.now(),
        )
        .returning(ScreenObservationDebugRecord.id)
    )
    return (await db.execute(stmt)).scalars().first() is not None


async def complete_screen_observation_debug_record(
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
    """仅允许仍持有有效租约的执行者写入成功终态。"""
    stmt = (
        update(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.id == record_id,
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.status == "analyzing",
            ScreenObservationDebugRecord.analysis_token == analysis_token,
            ScreenObservationDebugRecord.analysis_expires_at > func.now(),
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
            status="success",
            analysis_token=None,
            analysis_expires_at=None,
            error_code=None,
            error_message=None,
            latency_ms=latency_ms,
            updated_at=func.now(),
        )
        .returning(ScreenObservationDebugRecord)
    )
    return (await db.execute(stmt)).scalars().first()


async def fail_screen_observation_debug_record(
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
    """仅允许仍持有有效租约的执行者写入失败终态。"""
    stmt = (
        update(ScreenObservationDebugRecord)
        .where(
            ScreenObservationDebugRecord.id == record_id,
            ScreenObservationDebugRecord.user_id == user_id,
            ScreenObservationDebugRecord.character_id == character_id,
            ScreenObservationDebugRecord.status == "analyzing",
            ScreenObservationDebugRecord.analysis_token == analysis_token,
            ScreenObservationDebugRecord.analysis_expires_at > func.now(),
        )
        .values(
            status="failed",
            should_comment=False,
            analysis_token=None,
            analysis_expires_at=None,
            error_code=error_code,
            error_message=error_message,
            latency_ms=latency_ms,
            updated_at=func.now(),
        )
        .returning(ScreenObservationDebugRecord)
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
