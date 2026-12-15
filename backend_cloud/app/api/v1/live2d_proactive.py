"""Live2D proactive-message HTTP routes and response serializers."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.live2d_proactive.public import (
    ProactiveMessageAttemptResult,
    ProactiveMessagePreflightResult,
)
from app.models.auth import User
from app.schemas.chat_model import (
    Live2DProactiveAttemptResponse,
    Live2DProactiveMessageRequest,
    Live2DProactivePreflightRequest,
    Live2DProactivePreflightResponse,
    Live2DProactiveSignalRequest,
)
from app.schemas.common import ApiSuccessResponse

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
    """正式触发 Live2D 主动消息。

    这个接口承接两类来源：手动/Debug 直接触发，以及截图预检完成后的
    proactive_screen_observation follow-up。接口本身不生成回复，只把请求交给
    ChatFlowService 入队；入队成功后再由后台任务生成回复并通过 SSE 投递。
    """
    result = await chat_flow_service.enqueue_live2d_proactive_message(
        db=db,
        current_user=current_user,
        character_id=character_id,
        candidate_id=payload.candidate_id,
        topic=payload.topic,
        trace_id=_request_trace_id(request),
        trigger_type=payload.trigger_type,
        source=payload.source,
        observation_id=payload.observation_id,
        decision_ticket=payload.decision_ticket,
    )
    response_message = "accepted" if result.status == "queued" else "skipped"
    return success_response(_serialize_live2d_proactive_attempt_result(result), message=response_message)


@router.post(
    "/aichat/conversations/by-character/{character_id}/live2d/proactive-preflight",
    response_model=ApiSuccessResponse[Live2DProactivePreflightResponse],
    status_code=202,
    summary="预判断 Live2D 主动消息是否需要继续截图",
)
async def preflight_live2d_proactive_message(
    character_id: int,
    payload: Live2DProactivePreflightRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """截图前预检。

    桌宠开启“主动消息前截图”时先调用这里。后端按用户配置的主动频率和概率
    判断本轮候选是否成立；只有 ready 才允许前端继续截图、上传和视觉分析。
    """
    result = await chat_flow_service.preflight_live2d_proactive_message(
        db=db,
        current_user=current_user,
        character_id=character_id,
        candidate_id=payload.candidate_id,
    )
    response_message = "ready" if result.status == "ready" else "skipped"
    return success_response(_serialize_live2d_proactive_preflight_result(result), message=response_message)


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
        observation_id=None,
    )
    response_message = "accepted" if result.status == "queued" else "skipped"
    return success_response(_serialize_live2d_proactive_attempt_result(result), message=response_message)


def _serialize_live2d_proactive_preflight_result(result: ProactiveMessagePreflightResult) -> dict[str, object]:
    """序列化主动消息截图预检结果。"""
    return {
        "candidate_id": result.candidate_id,
        "status": result.status,
        "decision_ticket": result.decision_ticket,
        "skip_reason": result.skip_reason,
        "retry_after_seconds": result.retry_after_seconds,
        "next_check_after_seconds": result.next_check_after_seconds,
    }


def _serialize_live2d_proactive_attempt_result(result: ProactiveMessageAttemptResult) -> dict[str, object]:
    """序列化主动消息入队或跳过结果。"""
    return Live2DProactiveAttemptResponse.model_validate(
        result,
        from_attributes=True,
    ).model_dump(exclude_none=True)


__all__ = [
    "_serialize_live2d_proactive_attempt_result",
    "_serialize_live2d_proactive_preflight_result",
    "preflight_live2d_proactive_message",
    "report_live2d_proactive_signal",
    "router",
    "trigger_live2d_proactive_message",
]
