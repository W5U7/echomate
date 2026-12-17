"""Screen observation Debug API endpoints."""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.api.v1._debug_access import _ensure_debug_enabled
from app.api.v1._debug_serialization import _isoformat, _normalize_mapping
from app.core.errors import AppError, NotFoundError, ValidationError
from app.crud.character import get_owned_character
from app.db.database import get_async_db
from app.models.auth import User
from app.models.screen_observation_debug import ScreenObservationDebugRecord
from app.schemas.common import ApiSuccessResponse
from app.schemas.debug_model import (
    ScreenObservationDebugResponse,
    ScreenObservationImageBatchDeleteRequest,
    ScreenObservationImageDeleteResult,
)
from app.screen_observation.contracts import ScreenObservationImageState
from app.screen_observation.public import (
    get_screen_observation_analysis,
    list_screen_observation_analyses,
    load_screen_observation,
    resolve_screen_observation_image_state,
    run_screen_observation_image_task,
)
from app.services.screen_observation_privacy_service import (
    delete_screen_observation_image_for_user as delete_screen_observation_image_service,
)


router = APIRouter()


@router.get(
    "/characters/{character_id}/screen-observations",
    response_model=ApiSuccessResponse[list[ScreenObservationDebugResponse]],
    summary="查询角色最近屏幕观察调试记录",
)
async def list_character_screen_observation_debug_records(
    character_id: int,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    before_id: Annotated[int | None, Query(ge=1)] = None,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """查询指定角色最近的屏幕观察调试记录。"""
    _ensure_debug_enabled()
    await get_owned_character(db=db, user_id=current_user.id, character_id=character_id)
    records = await list_screen_observation_analyses(
        db,
        user_id=current_user.id,
        character_id=character_id,
        limit=limit,
        before_id=before_id,
    )
    serialized = await asyncio.gather(
        *[_serialize_screen_observation_debug_async(record) for record in records]
    )
    return success_response(
        [item.model_dump(mode="json") for item in serialized]
    )
@router.get(
    "/screen-observations/{observation_id}",
    response_model=ApiSuccessResponse[ScreenObservationDebugResponse],
    summary="按 observation_id 查询屏幕观察调试记录",
)
async def get_screen_observation_debug_record(
    observation_id: str,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """按 observation_id 查询屏幕观察调试记录。"""
    _ensure_debug_enabled()
    record = await get_screen_observation_analysis(
        db,
        user_id=current_user.id,
        observation_id=observation_id,
    )
    if record is None:
        raise NotFoundError(
            "Screen observation debug record not found",
            code="SCREEN_OBSERVATION_DEBUG_NOT_FOUND",
        )
    serialized = await _serialize_screen_observation_debug_async(record)
    return success_response(serialized.model_dump(mode="json"))


@router.get(
    "/screen-observations/{observation_id}/image",
    response_class=FileResponse,
    summary="读取屏幕观察原图",
)
async def get_screen_observation_debug_image(
    observation_id: str,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """仅在 Debug 开启、归属校验通过且原图存在时返回截图。"""
    _ensure_debug_enabled()
    record = await get_screen_observation_analysis(
        db,
        user_id=current_user.id,
        observation_id=observation_id,
    )
    if record is None:
        raise NotFoundError(
            "Screen observation debug record not found",
            code="SCREEN_OBSERVATION_DEBUG_NOT_FOUND",
        )
    try:
        observation = await run_screen_observation_image_task(
            load_screen_observation,
            user_id=current_user.id,
            character_id=record.character_id,
            observation_id=observation_id,
        )
    except (NotFoundError, ValidationError):
        raise NotFoundError(
            "Screen observation image not found",
            code="SCREEN_OBSERVATION_IMAGE_NOT_FOUND",
        ) from None
    return FileResponse(
        path=observation.path,
        media_type=observation.content_type,
        headers={"Cache-Control": "private, no-store, max-age=0"},
    )


@router.delete(
    "/screen-observations/{observation_id}/image",
    response_model=ApiSuccessResponse[ScreenObservationImageDeleteResult],
    summary="手动删除一张屏幕观察原图",
)
async def delete_screen_observation_debug_image(
    observation_id: str,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """仅允许删除当前用户已完成或失败的截图原图，保留调试记录。"""
    _ensure_debug_enabled()
    deleted_observation_id, deleted = await delete_screen_observation_image_service(
        db=db,
        user_id=current_user.id,
        observation_id=observation_id,
    )
    return success_response(
        ScreenObservationImageDeleteResult(
            observation_id=deleted_observation_id,
            deleted=deleted,
        ).model_dump(mode="json")
    )


@router.post(
    "/screen-observations/images/delete",
    response_model=ApiSuccessResponse[list[ScreenObservationImageDeleteResult]],
    summary="批量手动删除屏幕观察原图",
)
async def delete_screen_observation_debug_images(
    payload: ScreenObservationImageBatchDeleteRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """逐条校验归属和分析状态，返回每张原图的删除结果。"""
    _ensure_debug_enabled()
    results: list[ScreenObservationImageDeleteResult] = []
    for observation_id in dict.fromkeys(payload.observation_ids):
        try:
            deleted_observation_id, deleted = await delete_screen_observation_image_service(
                db=db,
                user_id=current_user.id,
                observation_id=observation_id,
            )
        except AppError as exc:
            results.append(
                ScreenObservationImageDeleteResult(
                    observation_id=observation_id,
                    deleted=False,
                    error_code=exc.code,
                )
            )
            continue
        results.append(
            ScreenObservationImageDeleteResult(
                observation_id=deleted_observation_id,
                deleted=deleted,
            )
        )
    return success_response([result.model_dump(mode="json") for result in results])


def _serialize_screen_observation_debug(
    record: ScreenObservationDebugRecord,
    *,
    image_state: ScreenObservationImageState | None = None,
) -> ScreenObservationDebugResponse:
    """序列化屏幕观察调试记录。"""
    if image_state is None:
        image_state = resolve_screen_observation_image_state(
            user_id=record.user_id,
            character_id=record.character_id,
            observation_id=record.observation_id,
        )
    return ScreenObservationDebugResponse.model_validate(
        {
            "id": record.id,
            "observation_id": record.observation_id,
            "trace_id": record.trace_id,
            "user_id": record.user_id,
            "character_id": record.character_id,
            "conversation_id": record.conversation_id,
            "file_url": image_state.file_url,
            "image_available": image_state.available,
            "content_type": record.content_type,
            "size": record.size,
            "width": record.width,
            "height": record.height,
            "source_name": record.source_name,
            "app_name": getattr(record, "app_name", None),
            "captured_at": _isoformat(record.captured_at),
            "model_name": record.model_name,
            "base_url": record.base_url,
            "request_json": _normalize_mapping(record.request_json),
            "response_json": _normalize_mapping(record.response_json),
            "raw_text": record.raw_text,
            "parsed_json": record.parsed_json,
            "action": getattr(record, "action", None),
            "summary": record.summary,
            "activity": record.activity,
            "visual_evidence": getattr(record, "visual_evidence", None),
            "compact_text": getattr(record, "compact_text", None),
            "topic_tag": getattr(record, "topic_tag", None),
            "app_category": getattr(record, "app_category", None),
            "confidence": record.confidence,
            "suggested_topic": record.suggested_topic,
            "should_comment": getattr(record, "should_comment", None),
            "exact_fingerprint": getattr(record, "exact_fingerprint", None),
            "perceptual_fingerprint": getattr(record, "perceptual_fingerprint", None),
            "reference_observation_id": getattr(record, "reference_observation_id", None),
            "comparison_anchor_observation_id": getattr(
                record, "comparison_anchor_observation_id", None
            ),
            "provider_reference_observation_id": getattr(
                record, "provider_reference_observation_id", None
            ),
            "semantic_anchor_observation_id": getattr(
                record, "semantic_anchor_observation_id", None
            ),
            "hash_similarity": getattr(record, "hash_similarity", None),
            "changed_pixel_ratio": getattr(record, "changed_pixel_ratio", None),
            "max_block_changed_ratio": getattr(record, "max_block_changed_ratio", None),
            "local_suppressed_count": getattr(record, "local_suppressed_count", 0) or 0,
            "anchor_hash_similarity": getattr(record, "anchor_hash_similarity", None),
            "anchor_changed_pixel_ratio": getattr(
                record, "anchor_changed_pixel_ratio", None
            ),
            "change_level": getattr(record, "change_level", None),
            "similar_streak": getattr(record, "similar_streak", 0),
            "semantic_reuse_count": getattr(record, "semantic_reuse_count", 0),
            "analysis_mode": getattr(record, "analysis_mode", None),
            "change_summary": getattr(record, "change_summary", None),
            "status": record.status,
            "error_code": record.error_code,
            "error_message": record.error_message,
            "latency_ms": record.latency_ms,
            "created_at": _isoformat(record.created_at),
            "updated_at": _isoformat(record.updated_at),
        }
    )


async def _serialize_screen_observation_debug_async(
    record: ScreenObservationDebugRecord,
) -> ScreenObservationDebugResponse:
    image_state = await run_screen_observation_image_task(
        resolve_screen_observation_image_state,
        user_id=record.user_id,
        character_id=record.character_id,
        observation_id=record.observation_id,
    )
    return _serialize_screen_observation_debug(record, image_state=image_state)


__all__ = ["router"]
