"""Live2D proactive-message HTTP routes and response serializers."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.live2d_proactive.public import ProactiveMessageAttemptResult
from app.models.auth import User
from app.schemas.chat_model import (
    Live2DCompanionActivityResponse,
    Live2DCompanionBondResponse,
    Live2DCompanionBondSyncRequest,
    Live2DProactiveAttemptResponse,
    Live2DProactiveFeedbackRequest,
    Live2DProactiveFeedbackResponse,
    Live2DProactiveMessageRequest,
    Live2DProactiveObserveAcceptedResponse,
    Live2DProactiveSignalRequest,
)
from app.schemas.common import ApiSuccessResponse
from app.services.screen_proactive_observe_service import proactive_observe_executor

from ._aichat_shared import _request_trace_id, chat_flow_service


router = APIRouter()


@router.post(
    "/aichat/conversations/by-character/{character_id}/live2d/proactive",
    response_model=ApiSuccessResponse[Live2DProactiveAttemptResponse],
    response_model_exclude_none=True,
    status_code=202,
    summary="触发 Live2D 桌宠主动消息",
)
async def trigger_live2d_proactive_message(
    character_id: int,
    payload: Live2DProactiveMessageRequest,
    request: Request,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """正式触发 Live2D 主动消息（手动触发、定时文本陪伴或调试调用）。"""
    result = await chat_flow_service.enqueue_live2d_proactive_message(
        db=db,
        current_user=current_user,
        character_id=character_id,
        candidate_id=payload.candidate_id,
        topic=payload.topic,
        trace_id=_request_trace_id(request),
        trigger_type=payload.trigger_type,
        source=payload.source,
    )
    response_message = "accepted" if result.status == "queued" else "skipped"
    return success_response(_serialize_live2d_proactive_attempt_result(result), message=response_message)


@router.post(
    "/aichat/conversations/by-character/{character_id}/live2d/proactive-observe",
    response_model=ApiSuccessResponse[Live2DProactiveObserveAcceptedResponse],
    response_model_exclude_none=True,
    status_code=202,
    summary="VLM-First 单步屏幕主动观察（202 异步受理）",
)
async def observe_live2d_proactive_screen(
    character_id: int,
    request: Request,
    current_image: UploadFile = File(...),
    anchor_image: UploadFile | None = File(default=None),
    candidate_id: str | None = Form(default=None),
    source_name: str | None = Form(default=None),
    app_name: str | None = Form(default=None),
    width: int | None = Form(default=None),
    height: int | None = Form(default=None),
    local_diff_json: str | None = Form(default=None),
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """单步受理屏幕观察图像并在后台异步执行 VLM 直出决策，通过共享 SSE 推送反馈。"""
    result = await proactive_observe_executor.accept_proactive_observe(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
        trace_id=_request_trace_id(request),
        current_image=current_image,
        anchor_image=anchor_image,
        candidate_id=candidate_id,
        source_name=source_name,
        app_name=app_name,
        width=width,
        height=height,
        local_diff_json=local_diff_json,
    )
    response_message = "accepted" if result.status == "accepted" else "skipped"
    return success_response(
        result.model_dump(mode="json", exclude_none=True),
        message=response_message,
    )


@router.post(
    "/aichat/conversations/by-character/{character_id}/live2d/proactive-feedback",
    response_model=ApiSuccessResponse[Live2DProactiveFeedbackResponse],
    status_code=200,
    summary="上报桌宠主动互动反馈信号（AIMD 节律调节）",
)
async def report_live2d_proactive_feedback(
    character_id: int,
    payload: Live2DProactiveFeedbackRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """原子更新主动互动的 AIMD 冷却退避、话题亲和度与每日气泡预算状态。"""
    result = await proactive_observe_executor.record_proactive_feedback(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
        payload=payload,
    )
    return success_response(result.model_dump(mode="json"))


@router.get(
    "/aichat/conversations/by-character/{character_id}/live2d/companion-bond",
    response_model=ApiSuccessResponse[Live2DCompanionBondResponse],
    status_code=200,
    summary="获取桌宠短时↔长时关系与冷战状态快照",
)
async def read_live2d_companion_bond(
    character_id: int,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """读取持久化于 character_profiles.proactive_policy_state.companion_bond 的轻量互动快照。"""
    result = await proactive_observe_executor.get_companion_bond(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
    )
    return success_response(result.model_dump(mode="json"))


@router.post(
    "/aichat/conversations/by-character/{character_id}/live2d/companion-bond",
    response_model=ApiSuccessResponse[Live2DCompanionBondResponse],
    status_code=200,
    summary="同步桌宠短时亲密/冷战/解压状态至持久层",
)
async def sync_live2d_companion_bond(
    character_id: int,
    payload: Live2DCompanionBondSyncRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """原子更新 companion_bond JSONB，并按需为史莱姆高频解压沉淀长期习惯记忆。"""
    result = await proactive_observe_executor.sync_companion_bond(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
        payload=payload,
    )
    return success_response(result.model_dump(mode="json"))


@router.get(
    "/aichat/conversations/by-character/{character_id}/live2d/companion-activity",
    response_model=ApiSuccessResponse[Live2DCompanionActivityResponse],
    status_code=200,
    summary="获取桌宠透明静默观察与伴随动作摘要（SpotMe）",
)
async def read_live2d_companion_activity(
    character_id: int,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """返回脱敏后的近期静默陪伴、微表情动作与每日气泡预算使用摘要。"""
    result = await proactive_observe_executor.get_companion_activity(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
    )
    return success_response(result.model_dump(mode="json"))


@router.post(
    "/aichat/conversations/by-character/{character_id}/live2d/proactive-signals",
    response_model=ApiSuccessResponse[Live2DProactiveAttemptResponse],
    response_model_exclude_none=True,
    status_code=202,
    summary="上报 Live2D 主动消息触发信号",
)
async def report_live2d_proactive_signal(
    character_id: int,
    payload: Live2DProactiveSignalRequest,
    request: Request,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """接收桌宠周期主动互动候选信号。"""
    result = await chat_flow_service.enqueue_live2d_proactive_message(
        db=db,
        current_user=current_user,
        character_id=character_id,
        candidate_id=payload.candidate_id,
        topic=None,
        trace_id=_request_trace_id(request),
        trigger_type="schedule",
        source="system_nudge",
    )
    response_message = "accepted" if result.status == "queued" else "skipped"
    return success_response(_serialize_live2d_proactive_attempt_result(result), message=response_message)


def _serialize_live2d_proactive_attempt_result(result: ProactiveMessageAttemptResult) -> dict[str, object]:
    """序列化主动消息入队或跳过结果。"""
    return Live2DProactiveAttemptResponse.model_validate(
        result,
        from_attributes=True,
    ).model_dump(exclude_none=True)


__all__ = [
    "_serialize_live2d_proactive_attempt_result",
    "observe_live2d_proactive_screen",
    "read_live2d_companion_activity",
    "read_live2d_companion_bond",
    "report_live2d_proactive_feedback",
    "report_live2d_proactive_signal",
    "router",
    "sync_live2d_companion_bond",
    "trigger_live2d_proactive_message",
]
