"""Message command and SSE HTTP routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user, get_current_user_without_session_hold
from app.api.response import success_response
from app.db.database import get_async_db
from app.models.auth import User
from app.schemas.chat_model import (
    ConversationChatRequest,
    ConversationQueuedResponse,
    ConversationResponse,
    MessageResponse,
)
from app.schemas.common import ApiSuccessResponse

from ._aichat_shared import _request_trace_id, chat_flow_service


router = APIRouter()


@router.post(
    "/aichat/conversations/by-character/{character_id}/messages",
    response_model=ApiSuccessResponse[ConversationQueuedResponse],
    status_code=202,
    summary="发送角色会话消息",
)
async def send_message_by_character(
    character_id: int,
    payload: ConversationChatRequest,
    request: Request,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """接收用户输入并写入消息合并窗口。

    这个接口返回 202 queued，不等待模型回复。用户消息会先落库，再被放入 Redis
    窗口；后台 MessageWindowWorker 到期后统一生成回复并通过 SSE 推回前端。
    """
    result = await chat_flow_service.enqueue_user_message(
        db=db,
        current_user=current_user,
        character_id=character_id,
        raw_text=payload.message,
        trace_id=_request_trace_id(request),
        reply_to_proactive_message_id=payload.reply_to_proactive_message_id,
        observation_id=payload.observation_id,
    )
    response_payload = {
        "conversation": ConversationResponse.model_validate(
            result.conversation,
            from_attributes=True,
        ).model_dump(mode="json"),
        "user_message": MessageResponse.model_validate(
            result.user_message,
            from_attributes=True,
        ).model_dump(mode="json"),
        "queued_count": result.queued_count,
        "merge_window_seconds": result.merge_window_seconds,
        "request_id": result.request_id,
        "trace_id": result.trace_id,
        "status": "queued",
    }
    return success_response(response_payload, message="accepted")


@router.get(
    "/aichat/events/stream",
    summary="聊天事件 SSE 流",
)
async def stream_message_events(
    request: Request,
    last_event_id: str | None = Query(None),
    current_user: User = Depends(get_current_user_without_session_hold),
):
    """打开当前用户的全局聊天 SSE 流。

    前端只需要建立一条用户级连接，后端事件里携带 character_id / conversation_id，
    ChatPanel 再按当前角色过滤 reply_chunk、reply_done 等事件。
    """
    async def event_generator():
        """把当前用户的 Redis SSE 事件转发为 StreamingResponse 数据块。"""
        resume_event_id = last_event_id or request.headers.get("last-event-id")
        async for chunk in chat_flow_service.stream_events(current_user.id, last_event_id=resume_event_id):
            yield chunk

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


__all__ = ["router", "send_message_by_character", "stream_message_events"]
