from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import logging
from time import perf_counter
from typing import Literal

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import AppError, ConflictError, NotFoundError, ValidationError
from app.conversation.public import commit_or_rollback, reload_conversation_or_raise
from app.crud.character import get_owned_character
from app.crud.conversation import (
    LIVE2D_CONVERSATION_CHANNEL,
    get_or_create_conversation,
)
from app.models.chat import Conversation
from app.models.screen_observation_debug import ScreenObservationDebugRecord
from app.schemas.screen_observation_model import (
    ScreenObservationAnalysisResponse,
    ScreenObservationCancelResponse,
    ScreenObservationPrivacyCleanupResponse,
    ScreenObservationResponse,
)
from app.screen_observation.contracts import LoadedScreenObservation, ScreenObservationUploadSource
from app.screen_observation.public import (
    ImageFeatures,
    ScreenObservationImageError,
    begin_screen_observation_analysis,
    cancel_screen_observation_analysis,
    changed_pixel_ratio,
    classify_change,
    complete_screen_observation_analysis,
    create_exact_fingerprint,
    create_screen_observation_analysis,
    delete_screen_observation_image,
    dhash_similarity,
    exact_fingerprints_equal,
    extract_image_features,
    fail_screen_observation_analysis,
    fingerprints_compatible,
    get_screen_observation_analysis,
    list_screen_observation_analyses,
    load_screen_observation,
    prepare_screen_observation_image_deletion,
    renew_screen_observation_analysis_claim,
    run_screen_observation_image_task,
    save_screen_observation_upload,
    validate_capture_session_id,
)
from app.services.screen_observation_analyzer import (
    ScreenObservationAnalysis,
    analyze_screen_observation,
    analyze_screen_observation_change,
    analyze_screen_observation_change_from_summary,
    read_screen_observation_model_config,
)


logger = logging.getLogger(__name__)

SCREEN_OBSERVATION_COMMENT_MIN_CONFIDENCE = 60
SCREEN_OBSERVATION_LOCAL_MODEL = "local/perceptual-diff-v1"
SCREEN_OBSERVATION_LOCAL_BASE_URL = "local"
SCREEN_OBSERVATION_MAX_SEMANTIC_REUSE_COUNT = 5
SCREEN_OBSERVATION_MAX_SEMANTIC_AGE = timedelta(minutes=30)
SCREEN_OBSERVATION_EXACT_KEY_ID = "k1"

ScreenObservationFinalChangeLevel = Literal["initial", "unchanged", "minor", "major"]


@dataclass(frozen=True, slots=True)
class ScreenObservationComparisonResult:
    analysis: ScreenObservationAnalysis
    exact_fingerprint: str
    perceptual_fingerprint: str
    reference_observation_id: str | None
    comparison_anchor_observation_id: str | None
    provider_reference_observation_id: str | None
    semantic_anchor_observation_id: str
    hash_similarity: float | None
    changed_pixel_ratio: float | None
    anchor_hash_similarity: float | None
    anchor_changed_pixel_ratio: float | None
    change_level: ScreenObservationFinalChangeLevel
    similar_streak: int
    semantic_reuse_count: int
    analysis_mode: str
    change_summary: str | None
    should_comment: bool


@dataclass(frozen=True, slots=True)
class PreparedScreenObservation:
    """已通过安全解码、可参与本地比较或双图模型调用的截图。"""

    observation: LoadedScreenObservation
    features: ImageFeatures


async def upload_screen_observation(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    trace_id: str,
    file: ScreenObservationUploadSource,
    source_name: str | None = None,
    captured_at: datetime | None = None,
    width: int | None = None,
    height: int | None = None,
    capture_session_id: str | None = None,
) -> ScreenObservationResponse:
    """Store an observation and create its initial debug record atomically."""
    stage = "metadata_validation"
    try:
        normalized_capture_session_id = validate_capture_session_id(capture_session_id)
        stage = "conversation_resolution"
        conversation = await _get_live2d_conversation(
            db=db,
            user_id=user_id,
            character_id=character_id,
        )
        stage = "image_storage"
        stored = await save_screen_observation_upload(
            file=file,
            user_id=user_id,
            character_id=character_id,
            source_name=source_name,
            captured_at=captured_at,
            width=width,
            height=height,
        )
    except AppError:
        raise
    except Exception as exc:
        _log_unexpected_upload_failure(trace_id=trace_id, stage=stage, exc=exc)
        raise

    stage = "ownership_lock"
    try:
        await get_owned_character(
            db=db,
            user_id=user_id,
            character_id=character_id,
            for_update=True,
        )
        stage = "model_configuration"
        model_config = read_screen_observation_model_config()
        stage = "debug_record_creation"
        await create_screen_observation_analysis(
            db,
            trace_id=trace_id,
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation.id,
            observation=stored,
            capture_session_id=normalized_capture_session_id,
            model_name=model_config.model,
            base_url=model_config.base_url,
            status="uploaded",
        )
        stage = "transaction_commit"
        await db.commit()
    except (Exception, asyncio.CancelledError) as exc:
        _log_unexpected_upload_failure(trace_id=trace_id, stage=stage, exc=exc)
        await db.rollback()
        await run_screen_observation_image_task(
            delete_screen_observation_image,
            user_id=user_id,
            character_id=character_id,
            observation_id=stored.observation_id,
        )
        raise

    return ScreenObservationResponse(
        observation_id=stored.observation_id,
        character_id=character_id,
        conversation_id=conversation.id,
        capture_session_id=normalized_capture_session_id,
        file_url=stored.file_url,
        content_type=stored.content_type,
        size=stored.size,
        width=stored.width,
        height=stored.height,
        source_name=stored.source_name,
        captured_at=stored.captured_at,
    )


async def analyze_uploaded_screen_observation(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    observation_id: str,
    trace_id: str,
) -> ScreenObservationAnalysisResponse:
    """Run visual analysis and persist only the environment-appropriate lifecycle data."""
    await _get_live2d_conversation(
        db=db,
        user_id=user_id,
        character_id=character_id,
    )
    started_at = perf_counter()
    model_config = read_screen_observation_model_config()
    try:
        await get_owned_character(
            db=db,
            user_id=user_id,
            character_id=character_id,
            for_update=True,
        )
        claim = await begin_screen_observation_analysis(
            db,
            user_id=user_id,
            character_id=character_id,
            observation_id=observation_id,
            trace_id=trace_id,
            model_name=model_config.model,
            base_url=model_config.base_url,
        )
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    if claim.replayed:
        return _analysis_response_from_record(claim.record)
    analysis_token = claim.analysis_token
    assert analysis_token is not None
    record_id = claim.record.id

    try:
        try:
            observation = await run_screen_observation_image_task(
                load_screen_observation,
                user_id=user_id,
                character_id=character_id,
                observation_id=observation_id,
            )
        except OSError:
            raise AppError(
                "Screen observation image could not be read",
                code="SCREEN_OBSERVATION_IMAGE_READ_FAILED",
            ) from None
        comparison = await _analyze_continuous_screen_observation(
            db=db,
            user_id=user_id,
            character_id=character_id,
            record_id=record_id,
            observation_id=observation_id,
            analysis_token=analysis_token,
            current=observation,
            reference_record=getattr(claim, "reference_record", None),
            semantic_anchor_record=getattr(claim, "semantic_anchor_record", None),
        )
    except Exception as exc:
        error_code = exc.code if isinstance(exc, AppError) else "SCREEN_OBSERVATION_ANALYSIS_FAILED"
        if settings.ENV == "production":
            error_message = "Screen observation analysis failed"
        else:
            error_message = exc.message if isinstance(exc, AppError) else str(exc)
        failed = await fail_screen_observation_analysis(
            db,
            record_id=record_id,
            user_id=user_id,
            character_id=character_id,
            analysis_token=analysis_token,
            error_code=error_code,
            error_message=error_message,
            latency_ms=_elapsed_ms(started_at),
        )
        if failed is None:
            await db.rollback()
        else:
            await commit_or_rollback(db)
            await _delete_production_screen_observation_image_best_effort(
                db=db, user_id=user_id, observation_id=observation_id
            )
        raise

    completed = await _complete_screen_observation_with_retry(
        db=db,
        record_id=record_id,
        user_id=user_id,
        character_id=character_id,
        analysis_token=analysis_token,
        comparison=comparison,
        latency_ms=_elapsed_ms(started_at),
    )
    if completed is not None:
        response = _analysis_response_from_record(completed)
        await _delete_production_screen_observation_image_best_effort(
            db=db, user_id=user_id, observation_id=observation_id
        )
        return response

    await db.rollback()
    persisted = await get_screen_observation_analysis(
        db,
        user_id=user_id,
        observation_id=observation_id,
    )
    if persisted is not None and persisted.character_id == character_id and persisted.status == "success":
        await db.rollback()
        return _analysis_response_from_record(persisted)
    await db.rollback()
    raise ConflictError(
        "Screen observation analysis claim was lost",
        code="SCREEN_OBSERVATION_ANALYSIS_CLAIM_LOST",
    )


async def cancel_uploaded_screen_observation(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> ScreenObservationCancelResponse:
    """把上传后被前端取消的截图显式收敛，避免留下 uploaded 队头。"""
    try:
        await get_owned_character(
            db=db,
            user_id=user_id,
            character_id=character_id,
            for_update=True,
        )
        record = await cancel_screen_observation_analysis(
            db,
            user_id=user_id,
            character_id=character_id,
            observation_id=observation_id,
        )
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    response = ScreenObservationCancelResponse(
        observation_id=record.observation_id,
        character_id=record.character_id,
    )
    await _delete_production_screen_observation_image_best_effort(
        db=db, user_id=user_id, observation_id=observation_id
    )
    return response


async def delete_screen_observation_image_for_user(
    *,
    db: AsyncSession,
    user_id: int,
    observation_id: str,
) -> tuple[str, bool]:
    """删除用户原图；正式接口和 Debug 工具共享同一归属/租约校验。"""
    record = await get_screen_observation_analysis(
        db,
        user_id=user_id,
        observation_id=observation_id,
    )
    if record is None:
        await db.rollback()
        raise NotFoundError(
            "Screen observation debug record not found",
            code="SCREEN_OBSERVATION_DEBUG_NOT_FOUND",
        )
    try:
        await get_owned_character(
            db=db,
            user_id=user_id,
            character_id=record.character_id,
            for_update=True,
        )
        locked = await prepare_screen_observation_image_deletion(
            db,
            user_id=user_id,
            character_id=record.character_id,
            observation_id=observation_id,
        )
        deleted = await run_screen_observation_image_task(
            delete_screen_observation_image,
            user_id=user_id,
            character_id=locked.character_id,
            observation_id=locked.observation_id,
        )
        # 原图删除后不再在数据库保留可访问 URL 或窗口来源名称。
        locked.file_url = ""
        locked.source_name = None
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return locked.observation_id, deleted


async def delete_character_screen_observation_images(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
) -> ScreenObservationPrivacyCleanupResponse:
    """删除角色全部可安全删除的原图。"""
    await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    await db.rollback()

    deleted_images = 0
    before_id: int | None = None
    while True:
        records = await list_screen_observation_analyses(
            db,
            user_id=user_id,
            character_id=character_id,
            limit=100,
            before_id=before_id,
        )
        if not records:
            await db.rollback()
            break
        before_id = records[-1].id
        for record in records:
            status = record.status
            if status == "uploaded":
                try:
                    await get_owned_character(
                        db=db,
                        user_id=user_id,
                        character_id=character_id,
                        for_update=True,
                    )
                    await cancel_screen_observation_analysis(
                        db,
                        user_id=user_id,
                        character_id=character_id,
                        observation_id=record.observation_id,
                    )
                    await commit_or_rollback(db)
                except ConflictError:
                    await db.rollback()
                    continue
                status = "superseded"
            if status not in {"success", "failed", "superseded"}:
                continue
            try:
                _, deleted = await delete_screen_observation_image_for_user(
                    db=db,
                    user_id=user_id,
                    observation_id=record.observation_id,
                )
            except ConflictError:
                continue
            if deleted:
                deleted_images += 1
        if len(records) < 100:
            await db.rollback()
            break

    return ScreenObservationPrivacyCleanupResponse(
        character_id=character_id,
        deleted_images=deleted_images,
    )


async def _delete_production_screen_observation_image_best_effort(
    *,
    db: AsyncSession,
    user_id: int,
    observation_id: str,
) -> None:
    """生产终态不保留原图；清理失败只记录类型，不暴露截图元数据。"""
    if settings.ENV != "production":
        return
    try:
        await delete_screen_observation_image_for_user(
            db=db,
            user_id=user_id,
            observation_id=observation_id,
        )
    except Exception as exc:
        logger.warning(
            "screen_observation_image_cleanup_failed exception_type=%s",
            type(exc).__name__,
        )


async def _get_live2d_conversation(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
) -> Conversation:
    await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    conversation, created = await get_or_create_conversation(
        db=db,
        user_id=user_id,
        character_id=character_id,
        channel=LIVE2D_CONVERSATION_CHANNEL,
    )
    if not created:
        return conversation

    await commit_or_rollback(db)
    return await reload_conversation_or_raise(db=db, conversation_id=conversation.id)


def _elapsed_ms(started_at: float) -> int:
    return max(0, round((perf_counter() - started_at) * 1000))


def _analysis_response_from_record(
    record: ScreenObservationDebugRecord,
) -> ScreenObservationAnalysisResponse:
    """只从已提交的 success 记录构造返回值，支持响应丢失后的幂等重放。"""
    if record.status != "success" or record.summary is None or record.activity is None or record.confidence is None:
        raise AppError(
            "Persisted screen observation analysis is incomplete",
            code="SCREEN_OBSERVATION_ANALYSIS_RESULT_INVALID",
            status_code=500,
        )
    return ScreenObservationAnalysisResponse(
        observation_id=record.observation_id,
        character_id=record.character_id,
        conversation_id=record.conversation_id,
        model=record.model_name,
        summary=record.summary,
        activity=record.activity,
        confidence=record.confidence,
        suggested_topic=record.suggested_topic,
        should_comment=record.should_comment is True,
        reference_observation_id=getattr(record, "reference_observation_id", None),
        hash_similarity=getattr(record, "hash_similarity", None),
        changed_pixel_ratio=getattr(record, "changed_pixel_ratio", None),
        change_level=getattr(record, "change_level", None),
        similar_streak=getattr(record, "similar_streak", 0),
        change_summary=getattr(record, "change_summary", None),
    )


async def _analyze_continuous_screen_observation(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    record_id: int,
    observation_id: str,
    analysis_token: str,
    current: LoadedScreenObservation,
    reference_record: ScreenObservationDebugRecord | None,
    semantic_anchor_record: ScreenObservationDebugRecord | None,
) -> ScreenObservationComparisonResult:
    """在已固定的前驱/锚点上选择本地复用、单图、双图或语义降级。"""
    current_prepared, exact_fingerprint = await _prepare_current_screen_observation(
        current
    )
    current_features = current_prepared.features
    perceptual_fingerprint = current_features.dhash_fingerprint
    if reference_record is None or not _record_has_compatible_fingerprints(
        reference_record,
        exact_fingerprint=exact_fingerprint,
        perceptual_fingerprint=perceptual_fingerprint,
    ):
        analysis = await _run_provider_with_lease(
            db=db,
            record_id=record_id,
            user_id=user_id,
            character_id=character_id,
            analysis_token=analysis_token,
            provider=lambda: analyze_screen_observation(current_prepared.observation),
        )
        return _provider_result(
            analysis=analysis,
            exact_fingerprint=exact_fingerprint,
            perceptual_fingerprint=perceptual_fingerprint,
            reference_record=reference_record,
            comparison_anchor_observation_id=None,
            provider_reference_observation_id=None,
            hash_similarity=None,
            pixel_ratio=None,
            anchor_hash_similarity=None,
            anchor_pixel_ratio=None,
            analysis_mode="initial",
            observation_id=observation_id,
            force_initial=True,
        )

    hash_similarity = dhash_similarity(
        reference_record.perceptual_fingerprint,
        perceptual_fingerprint,
    )
    reference_prepared = await _try_prepare_reference(
        user_id=user_id,
        character_id=character_id,
        observation_id=reference_record.observation_id,
    )
    if (
        semantic_anchor_record is not None
        and semantic_anchor_record.observation_id == reference_record.observation_id
    ):
        anchor_prepared = reference_prepared
    elif semantic_anchor_record is not None:
        anchor_prepared = await _try_prepare_reference(
            user_id=user_id,
            character_id=character_id,
            observation_id=semantic_anchor_record.observation_id,
        )
    else:
        anchor_prepared = None

    reference_features = (
        reference_prepared.features if reference_prepared is not None else None
    )
    pixel_ratio = (
        changed_pixel_ratio(reference_features.thumbnail_rgb, current_features.thumbnail_rgb)
        if reference_features is not None
        else None
    )

    exact_equal = exact_fingerprints_equal(reference_record.exact_fingerprint, exact_fingerprint)
    if reference_features is None and not exact_equal:
        anchor_hash_similarity, anchor_pixel_ratio, _ = _compare_anchor(
            current_features=current_features,
            semantic_anchor_record=semantic_anchor_record,
            anchor_prepared=anchor_prepared,
        )
        provider_reference_record = semantic_anchor_record or reference_record
        if anchor_prepared is not None:
            analysis = await _run_provider_with_lease(
                db=db,
                record_id=record_id,
                user_id=user_id,
                character_id=character_id,
                analysis_token=analysis_token,
                provider=lambda: analyze_screen_observation_change(
                    anchor_prepared.observation,
                    current_prepared.observation,
                ),
            )
            analysis_mode = "dual"
        else:
            analysis = await _run_semantic_fallback(
                db=db,
                record_id=record_id,
                user_id=user_id,
                character_id=character_id,
                analysis_token=analysis_token,
                reference_record=semantic_anchor_record or reference_record,
                current=current_prepared.observation,
            )
            analysis_mode = "semantic_fallback"
        return _provider_result(
            analysis=analysis,
            exact_fingerprint=exact_fingerprint,
            perceptual_fingerprint=perceptual_fingerprint,
            reference_record=reference_record,
            comparison_anchor_observation_id=(
                semantic_anchor_record.observation_id
                if semantic_anchor_record is not None
                else None
            ),
            provider_reference_observation_id=provider_reference_record.observation_id,
            hash_similarity=hash_similarity,
            pixel_ratio=None,
            anchor_hash_similarity=anchor_hash_similarity,
            anchor_pixel_ratio=anchor_pixel_ratio,
            analysis_mode=analysis_mode,
            observation_id=observation_id,
        )

    local_level = (
        "unchanged"
        if exact_equal
        else classify_change(hash_similarity, pixel_ratio)
    )
    anchor_hash_similarity, anchor_pixel_ratio, anchor_candidate_major = _compare_anchor(
        current_features=current_features,
        semantic_anchor_record=semantic_anchor_record,
        anchor_prepared=anchor_prepared,
    )
    if local_level == "candidate_major":
        assert reference_prepared is not None
        anchor_is_distinct = bool(
            semantic_anchor_record is not None
            and semantic_anchor_record.observation_id != reference_record.observation_id
        )
        if anchor_is_distinct and anchor_candidate_major and anchor_prepared is not None:
            analysis = await _run_provider_with_lease(
                db=db,
                record_id=record_id,
                user_id=user_id,
                character_id=character_id,
                analysis_token=analysis_token,
                provider=lambda: analyze_screen_observation_change(
                    anchor_prepared.observation,
                    current_prepared.observation,
                ),
            )
            analysis_mode = "dual"
            comparison_anchor_observation_id = semantic_anchor_record.observation_id
            provider_reference_observation_id = semantic_anchor_record.observation_id
        else:
            analysis = await _run_provider_with_lease(
                db=db,
                record_id=record_id,
                user_id=user_id,
                character_id=character_id,
                analysis_token=analysis_token,
                provider=lambda: analyze_screen_observation_change(
                    reference_prepared.observation,
                    current_prepared.observation,
                ),
            )
            analysis_mode = "dual"
            comparison_anchor_observation_id = (
                semantic_anchor_record.observation_id
                if semantic_anchor_record is not None
                else None
            )
            provider_reference_observation_id = reference_record.observation_id
        return _provider_result(
            analysis=analysis,
            exact_fingerprint=exact_fingerprint,
            perceptual_fingerprint=perceptual_fingerprint,
            reference_record=reference_record,
            comparison_anchor_observation_id=comparison_anchor_observation_id,
            provider_reference_observation_id=provider_reference_observation_id,
            hash_similarity=hash_similarity,
            pixel_ratio=pixel_ratio,
            anchor_hash_similarity=anchor_hash_similarity,
            anchor_pixel_ratio=anchor_pixel_ratio,
            analysis_mode=analysis_mode,
            observation_id=observation_id,
        )

    next_reuse_count = max(0, reference_record.semantic_reuse_count) + 1
    anchor_expired = _semantic_anchor_expired(semantic_anchor_record)
    must_periodically_refresh = (
        next_reuse_count >= SCREEN_OBSERVATION_MAX_SEMANTIC_REUSE_COUNT
        or anchor_expired
    )
    if anchor_candidate_major or must_periodically_refresh:
        if anchor_prepared is not None:
            analysis = await _run_provider_with_lease(
                db=db,
                record_id=record_id,
                user_id=user_id,
                character_id=character_id,
                analysis_token=analysis_token,
                provider=lambda: analyze_screen_observation_change(
                    anchor_prepared.observation,
                    current_prepared.observation,
                ),
            )
            analysis_mode = "dual"
        else:
            analysis = await _run_semantic_fallback(
                db=db,
                record_id=record_id,
                user_id=user_id,
                character_id=character_id,
                analysis_token=analysis_token,
                reference_record=semantic_anchor_record or reference_record,
                current=current_prepared.observation,
            )
            analysis_mode = "semantic_fallback"
        orchestration_mode = (
            analysis_mode if anchor_candidate_major else "semantic_refresh"
        )
        refreshed = _provider_result(
            analysis=analysis,
            exact_fingerprint=exact_fingerprint,
            perceptual_fingerprint=perceptual_fingerprint,
            reference_record=reference_record,
            comparison_anchor_observation_id=(
                semantic_anchor_record.observation_id
                if semantic_anchor_record is not None
                else None
            ),
            provider_reference_observation_id=(
                semantic_anchor_record.observation_id
                if semantic_anchor_record is not None
                else reference_record.observation_id
            ),
            hash_similarity=hash_similarity,
            pixel_ratio=pixel_ratio,
            anchor_hash_similarity=anchor_hash_similarity,
            anchor_pixel_ratio=anchor_pixel_ratio,
            analysis_mode=orchestration_mode,
            observation_id=observation_id,
        )
        return refreshed

    return _reused_result(
        reference_record=reference_record,
        comparison_anchor_observation_id=(
            semantic_anchor_record.observation_id
            if semantic_anchor_record is not None
            else None
        ),
        exact_fingerprint=exact_fingerprint,
        perceptual_fingerprint=perceptual_fingerprint,
        hash_similarity=hash_similarity,
        pixel_ratio=pixel_ratio,
        anchor_hash_similarity=anchor_hash_similarity,
        anchor_pixel_ratio=anchor_pixel_ratio,
        change_level=local_level,
        next_reuse_count=next_reuse_count,
    )


def _record_has_compatible_fingerprints(
    record: ScreenObservationDebugRecord,
    *,
    exact_fingerprint: str,
    perceptual_fingerprint: str,
) -> bool:
    """缺指纹/版本断点时建立新基准，不越过最近 success 去找更老截图。"""
    return bool(
        record.summary
        and record.activity
        and record.confidence is not None
        and record.semantic_anchor_observation_id
        and fingerprints_compatible(record.exact_fingerprint, exact_fingerprint)
        and fingerprints_compatible(record.perceptual_fingerprint, perceptual_fingerprint)
    )


def _exact_fingerprint(features: ImageFeatures) -> str:
    canonical = features.canonical
    key = sha256(
        b"echomate.screen-observation.exact-fingerprint-key-v1\x00"
        + settings.SECRET_KEY.encode("utf-8")
    ).digest()
    return create_exact_fingerprint(
        canonical.rgb_bytes,
        canonical.width,
        canonical.height,
        hmac_key=key,
        key_id=SCREEN_OBSERVATION_EXACT_KEY_ID,
    )


def _observation_content(observation: LoadedScreenObservation) -> bytes:
    content = getattr(observation, "content", b"")
    if content:
        return bytes(content)
    return observation.path.read_bytes()


def _prepare_loaded_screen_observation_sync(
    observation: LoadedScreenObservation,
) -> PreparedScreenObservation:
    content = _observation_content(observation)
    features = extract_image_features(
        content,
        expected_content_type=observation.content_type,
        expected_width=observation.width,
        expected_height=observation.height,
    )
    snapshot = observation
    if not getattr(observation, "content", b""):
        snapshot = replace(observation, content=content)
    return PreparedScreenObservation(observation=snapshot, features=features)


def _prepare_current_screen_observation_sync(
    observation: LoadedScreenObservation,
) -> tuple[PreparedScreenObservation, str]:
    prepared = _prepare_loaded_screen_observation_sync(observation)
    return prepared, _exact_fingerprint(prepared.features)


async def _prepare_current_screen_observation(
    observation: LoadedScreenObservation,
) -> tuple[PreparedScreenObservation, str]:
    try:
        return await run_screen_observation_image_task(
            _prepare_current_screen_observation_sync,
            observation,
        )
    except ScreenObservationImageError as exc:
        raise _analysis_image_validation_error(exc) from None
    except OSError:
        raise AppError(
            "Screen observation image could not be read",
            code="SCREEN_OBSERVATION_IMAGE_READ_FAILED",
        ) from None


def _load_and_prepare_reference_sync(
    *,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> PreparedScreenObservation:
    observation = load_screen_observation(
        user_id=user_id,
        character_id=character_id,
        observation_id=observation_id,
    )
    return _prepare_loaded_screen_observation_sync(observation)


async def _try_prepare_reference(
    *,
    user_id: int,
    character_id: int,
    observation_id: str,
) -> PreparedScreenObservation | None:
    try:
        return await run_screen_observation_image_task(
            _load_and_prepare_reference_sync,
            user_id=user_id,
            character_id=character_id,
            observation_id=observation_id,
        )
    except (NotFoundError, ValidationError, ScreenObservationImageError, OSError):
        return None


def _compare_anchor(
    *,
    current_features: ImageFeatures,
    semantic_anchor_record: ScreenObservationDebugRecord | None,
    anchor_prepared: PreparedScreenObservation | None,
) -> tuple[float | None, float | None, bool]:
    if semantic_anchor_record is None:
        return None, None, False
    anchor_hash_similarity = dhash_similarity(
        semantic_anchor_record.perceptual_fingerprint,
        current_features.dhash_fingerprint,
    )
    if anchor_prepared is None:
        return anchor_hash_similarity, None, False
    anchor_pixel_ratio = changed_pixel_ratio(
        anchor_prepared.features.thumbnail_rgb,
        current_features.thumbnail_rgb,
    )
    return (
        anchor_hash_similarity,
        anchor_pixel_ratio,
        classify_change(anchor_hash_similarity, anchor_pixel_ratio) == "candidate_major",
    )


def _analysis_image_validation_error(
    exc: ScreenObservationImageError,
) -> ValidationError:
    if exc.reason == "limit_exceeded":
        return ValidationError(
            "Screen observation image exceeds the safe decode limit",
            code="SCREEN_OBSERVATION_IMAGE_LIMIT_EXCEEDED",
        )
    if exc.reason == "dimension_mismatch":
        return ValidationError(
            "Screen observation image dimensions do not match stored metadata",
            code="SCREEN_OBSERVATION_IMAGE_DIMENSION_MISMATCH",
        )
    if exc.reason == "multiframe_unsupported":
        return ValidationError(
            "Animated or multi-frame screen observations are unsupported",
            code="SCREEN_OBSERVATION_MULTIFRAME_UNSUPPORTED",
        )
    return ValidationError(
        "Screen observation image could not be decoded safely",
        code="SCREEN_OBSERVATION_IMAGE_DECODE_FAILED",
    )


def _semantic_anchor_expired(record: ScreenObservationDebugRecord | None) -> bool:
    if record is None or record.created_at is None:
        return True
    created_at = record.created_at
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    return datetime.now(timezone.utc) - created_at >= SCREEN_OBSERVATION_MAX_SEMANTIC_AGE


async def _run_provider_with_lease(
    *,
    db: AsyncSession,
    record_id: int,
    user_id: int,
    character_id: int,
    analysis_token: str,
    provider: Callable[[], Awaitable[ScreenObservationAnalysis]],
) -> ScreenObservationAnalysis:
    await get_owned_character(
        db=db,
        user_id=user_id,
        character_id=character_id,
        for_update=True,
    )
    lease_active = await renew_screen_observation_analysis_claim(
        db,
        record_id=record_id,
        user_id=user_id,
        character_id=character_id,
        analysis_token=analysis_token,
    )
    if not lease_active:
        await db.rollback()
        raise ConflictError(
            "Screen observation analysis claim was lost",
            code="SCREEN_OBSERVATION_ANALYSIS_CLAIM_LOST",
        )
    await commit_or_rollback(db)
    return await provider()


async def _run_semantic_fallback(
    *,
    db: AsyncSession,
    record_id: int,
    user_id: int,
    character_id: int,
    analysis_token: str,
    reference_record: ScreenObservationDebugRecord,
    current: LoadedScreenObservation,
) -> ScreenObservationAnalysis:
    assert reference_record.summary is not None
    assert reference_record.activity is not None
    return await _run_provider_with_lease(
        db=db,
        record_id=record_id,
        user_id=user_id,
        character_id=character_id,
        analysis_token=analysis_token,
        provider=lambda: analyze_screen_observation_change_from_summary(
            reference_record.summary,
            reference_record.activity,
            current,
        ),
    )


def _provider_result(
    *,
    analysis: ScreenObservationAnalysis,
    exact_fingerprint: str,
    perceptual_fingerprint: str,
    reference_record: ScreenObservationDebugRecord | None,
    comparison_anchor_observation_id: str | None,
    provider_reference_observation_id: str | None,
    hash_similarity: float | None,
    pixel_ratio: float | None,
    anchor_hash_similarity: float | None,
    anchor_pixel_ratio: float | None,
    analysis_mode: str,
    observation_id: str,
    force_initial: bool = False,
) -> ScreenObservationComparisonResult:
    if force_initial:
        change_level: ScreenObservationFinalChangeLevel = "initial"
        change_summary = None
        should_comment = analysis.confidence >= SCREEN_OBSERVATION_COMMENT_MIN_CONFIDENCE
        similar_streak = 0
    else:
        if analysis.change_level not in {"minor", "major"} or not analysis.change_summary:
            raise AppError(
                "Screen observation change analysis is incomplete",
                code="SCREEN_OBSERVATION_CHANGE_RESULT_INVALID",
                status_code=502,
            )
        change_level = analysis.change_level
        change_summary = analysis.change_summary
        should_comment = bool(
            change_level == "major"
            and analysis.confidence >= SCREEN_OBSERVATION_COMMENT_MIN_CONFIDENCE
            and analysis.model_should_comment is True
        )
        similar_streak = (
            max(0, reference_record.similar_streak) + 1
            if change_level == "minor" and reference_record is not None
            else 0
        )
    return ScreenObservationComparisonResult(
        analysis=analysis,
        exact_fingerprint=exact_fingerprint,
        perceptual_fingerprint=perceptual_fingerprint,
        reference_observation_id=(
            reference_record.observation_id if reference_record is not None else None
        ),
        comparison_anchor_observation_id=comparison_anchor_observation_id,
        provider_reference_observation_id=provider_reference_observation_id,
        semantic_anchor_observation_id=observation_id,
        hash_similarity=hash_similarity,
        changed_pixel_ratio=pixel_ratio,
        anchor_hash_similarity=anchor_hash_similarity,
        anchor_changed_pixel_ratio=anchor_pixel_ratio,
        change_level=change_level,
        similar_streak=similar_streak,
        semantic_reuse_count=0,
        analysis_mode=analysis_mode,
        change_summary=change_summary,
        should_comment=should_comment,
    )


def _reused_result(
    *,
    reference_record: ScreenObservationDebugRecord,
    comparison_anchor_observation_id: str | None,
    exact_fingerprint: str,
    perceptual_fingerprint: str,
    hash_similarity: float | None,
    pixel_ratio: float | None,
    anchor_hash_similarity: float | None,
    anchor_pixel_ratio: float | None,
    change_level: str,
    next_reuse_count: int,
) -> ScreenObservationComparisonResult:
    assert change_level in {"unchanged", "minor"}
    assert reference_record.summary is not None
    assert reference_record.activity is not None
    assert reference_record.confidence is not None
    assert reference_record.semantic_anchor_observation_id is not None
    parsed_json: dict[str, object] = {
        "analysis_mode": "reused",
        "change_level": change_level,
        "reference_observation_id": reference_record.observation_id,
        "hash_similarity": hash_similarity,
        "changed_pixel_ratio": pixel_ratio,
    }
    analysis = ScreenObservationAnalysis(
        base_url=SCREEN_OBSERVATION_LOCAL_BASE_URL,
        model=SCREEN_OBSERVATION_LOCAL_MODEL,
        summary=reference_record.summary,
        activity=reference_record.activity,
        confidence=reference_record.confidence,
        suggested_topic=None,
        request_json={"analysis_mode": "reused", "images": []},
        response_json={},
        raw_text="",
        parsed_json=parsed_json,
        change_level=None,
        change_summary=None,
        model_should_comment=False,
    )
    return ScreenObservationComparisonResult(
        analysis=analysis,
        exact_fingerprint=exact_fingerprint,
        perceptual_fingerprint=perceptual_fingerprint,
        reference_observation_id=reference_record.observation_id,
        comparison_anchor_observation_id=comparison_anchor_observation_id,
        provider_reference_observation_id=None,
        semantic_anchor_observation_id=reference_record.semantic_anchor_observation_id,
        hash_similarity=hash_similarity,
        changed_pixel_ratio=pixel_ratio,
        anchor_hash_similarity=anchor_hash_similarity,
        anchor_changed_pixel_ratio=anchor_pixel_ratio,
        change_level=change_level,  # type: ignore[arg-type]
        similar_streak=max(0, reference_record.similar_streak) + 1,
        semantic_reuse_count=next_reuse_count,
        analysis_mode="reused",
        change_summary=None,
        should_comment=False,
    )


def _log_unexpected_upload_failure(
    *,
    trace_id: str,
    stage: str,
    exc: BaseException,
) -> None:
    if isinstance(exc, (AppError, asyncio.CancelledError)):
        return
    # Do not log exception messages or traceback here: storage and multipart
    # failures can contain local paths, source names or other captured metadata.
    logger.error(
        "screen_observation_upload_failed trace_id=%s stage=%s exception_type=%s",
        trace_id,
        stage,
        type(exc).__name__,
    )


async def _complete_screen_observation_with_retry(
    *,
    db: AsyncSession,
    record_id: int,
    user_id: int,
    character_id: int,
    analysis_token: str,
    comparison: ScreenObservationComparisonResult,
    latency_ms: int,
) -> ScreenObservationDebugRecord | None:
    """终态写/提交瞬时失败时只重试 fencing CAS，不重复调用视觉模型。"""
    for attempt in range(2):
        try:
            analysis = comparison.analysis
            retain_diagnostics = settings.ENV != "production"
            completed = await complete_screen_observation_analysis(
                db,
                record_id=record_id,
                user_id=user_id,
                character_id=character_id,
                analysis_token=analysis_token,
                model_name=analysis.model,
                base_url=analysis.base_url,
                request_json=analysis.request_json if retain_diagnostics else {},
                response_json=analysis.response_json if retain_diagnostics else {},
                raw_text=analysis.raw_text if retain_diagnostics else "",
                parsed_json=analysis.parsed_json if retain_diagnostics else None,
                summary=analysis.summary,
                activity=analysis.activity,
                confidence=analysis.confidence,
                suggested_topic=analysis.suggested_topic,
                should_comment=comparison.should_comment,
                exact_fingerprint=comparison.exact_fingerprint,
                perceptual_fingerprint=comparison.perceptual_fingerprint,
                reference_observation_id=comparison.reference_observation_id,
                comparison_anchor_observation_id=comparison.comparison_anchor_observation_id,
                provider_reference_observation_id=comparison.provider_reference_observation_id,
                semantic_anchor_observation_id=comparison.semantic_anchor_observation_id,
                hash_similarity=comparison.hash_similarity,
                changed_pixel_ratio=comparison.changed_pixel_ratio,
                anchor_hash_similarity=comparison.anchor_hash_similarity,
                anchor_changed_pixel_ratio=comparison.anchor_changed_pixel_ratio,
                change_level=comparison.change_level,
                similar_streak=comparison.similar_streak,
                semantic_reuse_count=comparison.semantic_reuse_count,
                analysis_mode=comparison.analysis_mode,
                change_summary=comparison.change_summary,
                latency_ms=latency_ms,
            )
            if completed is None:
                await db.rollback()
                return None
            await db.commit()
            return completed
        except Exception:
            await db.rollback()
            if attempt == 1:
                raise
    raise AssertionError("unreachable")


__all__ = [
    "analyze_uploaded_screen_observation",
    "cancel_uploaded_screen_observation",
    "delete_character_screen_observation_images",
    "delete_screen_observation_image_for_user",
    "upload_screen_observation",
]
