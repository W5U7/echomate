from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.models.auth import User
from app.schemas.screen_observation_model import (
    ScreenObservationAnalysisResponse,
    ScreenObservationCancelResponse,
    ScreenObservationPrivacyCleanupResponse,
    ScreenObservationResponse,
)
from app.schemas.common import ApiSuccessResponse
from app.services import screen_observation_service

from ._aichat_shared import _request_trace_id


router = APIRouter()


@router.post(
    "/aichat/conversations/by-character/{character_id}/screen-observations",
    response_model=ApiSuccessResponse[ScreenObservationResponse],
    summary="上传当前屏幕观察截图",
)
async def upload_screen_observation(
    character_id: int,
    request: Request,
    file: UploadFile = File(...),
    source_name: str | None = Form(default=None),
    captured_at: datetime | None = Form(default=None),
    width: int | None = Form(default=None),
    height: int | None = Form(default=None),
    capture_session_id: str | None = Form(default=None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    """保存桌宠截图，并立即创建可管理的 uploaded 调试记录。"""
    result = await screen_observation_service.upload_screen_observation(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
        trace_id=_request_trace_id(request),
        file=file,
        source_name=source_name,
        captured_at=captured_at,
        width=width,
        height=height,
        capture_session_id=capture_session_id,
    )
    return success_response(result.model_dump(mode="json"))


@router.post(
    "/aichat/conversations/by-character/{character_id}/screen-observations/{observation_id}/analyze",
    response_model=ApiSuccessResponse[ScreenObservationAnalysisResponse],
    summary="分析当前屏幕观察截图",
)
async def analyze_uploaded_screen_observation(
    character_id: int,
    observation_id: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    """分析已上传截图并写入截图 Debug 记录。

    自动主动消息链路只传 observation_id；后端会读取 suggested_topic 作为不可信的
    话题参考，并把视觉分析记录和后续 proactive event/task 串起来。
    """
    result = await screen_observation_service.analyze_uploaded_screen_observation(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
        observation_id=observation_id,
        trace_id=_request_trace_id(request),
    )
    return success_response(result.model_dump(mode="json"))


@router.post(
    "/aichat/conversations/by-character/{character_id}/screen-observations/{observation_id}/cancel",
    response_model=ApiSuccessResponse[ScreenObservationCancelResponse],
    summary="取消尚未开始分析的屏幕观察截图",
)
async def cancel_uploaded_screen_observation(
    character_id: int,
    observation_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    """前端工作流失效时显式终态化 uploaded 记录，避免阻塞后续连续观察。"""
    result = await screen_observation_service.cancel_uploaded_screen_observation(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
        observation_id=observation_id,
    )
    return success_response(result.model_dump(mode="json"))


@router.delete(
    "/aichat/conversations/by-character/{character_id}/screen-observations/images",
    response_model=ApiSuccessResponse[ScreenObservationPrivacyCleanupResponse],
    summary="清理角色保留的屏幕观察原图",
)
async def delete_character_screen_observation_images(
    character_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    """正式用户接口：补扫并删除角色全部可安全删除的原图。"""
    result = await screen_observation_service.delete_character_screen_observation_images(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
    )
    return success_response(result.model_dump(mode="json"))
