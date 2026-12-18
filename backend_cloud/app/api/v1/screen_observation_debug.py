"""Screen observation Debug API endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.api.v1._debug_access import _ensure_debug_enabled
from app.api.v1._debug_serialization import _isoformat, _normalize_mapping
from app.core.errors import NotFoundError
from app.crud.character import get_owned_character
from app.db.database import get_async_db
from app.models.auth import User
from app.models.screen_observation_debug import ScreenObservationDebugRecord
from app.schemas.common import ApiSuccessResponse
from app.schemas.debug_model import ScreenObservationDebugResponse
from app.screen_observation.public import (
    get_screen_observation_analysis,
    list_screen_observation_analyses,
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
    return success_response(
        [_serialize_screen_observation_debug(record).model_dump(mode="json") for record in records]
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
    serialized = _serialize_screen_observation_debug(record)
    return success_response(serialized.model_dump(mode="json"))


def _serialize_screen_observation_debug(
    record: ScreenObservationDebugRecord,
) -> ScreenObservationDebugResponse:
    """序列化屏幕观察调试记录。"""
    return ScreenObservationDebugResponse.model_validate(
        {
            "id": record.id,
            "observation_id": record.observation_id,
            "trace_id": record.trace_id,
            "user_id": record.user_id,
            "character_id": record.character_id,
            "conversation_id": record.conversation_id,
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
            "perceptual_fingerprint": getattr(record, "perceptual_fingerprint", None),
            "reference_observation_id": getattr(record, "reference_observation_id", None),
            "hash_similarity": getattr(record, "hash_similarity", None),
            "changed_pixel_ratio": getattr(record, "changed_pixel_ratio", None),
            "max_block_changed_ratio": getattr(record, "max_block_changed_ratio", None),
            "local_suppressed_count": getattr(record, "local_suppressed_count", 0) or 0,
            "change_level": getattr(record, "change_level", None),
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


__all__ = ["router"]
