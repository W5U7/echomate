"""Conversation query and clear HTTP routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.models.auth import User
from app.schemas.chat_model import (
    ConversationClearResponse,
    ConversationMessagesResponse,
    ConversationResponse,
    MessageResponse,
)
from app.schemas.common import ApiSuccessResponse

from ._aichat_shared import chat_flow_service


router = APIRouter()


@router.get(
    "/aichat/conversations/by-character/{character_id}/messages",
    response_model=ApiSuccessResponse[ConversationMessagesResponse],
    summary="获取角色会话消息",
)
async def get_messages_by_character(
    character_id: int,
    limit: int = Query(50, ge=1, le=100),
    before_id: int | None = Query(None, ge=1),
    channel: str = Query("chat", pattern="^(chat|live2d)$"),
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """读取指定角色会话的消息列表。

    这个接口服务前端初始化聊天面板，实际消息范围由 ChatFlowService 和 CRUD 查询控制。
    """
    result = await chat_flow_service.get_conversation_messages(
        db=db,
        current_user=current_user,
        character_id=character_id,
        limit=limit,
        before_id=before_id,
        channel=channel,
    )
    payload = {
        "conversation": ConversationResponse.model_validate(
            result.conversation,
            from_attributes=True,
        ).model_dump(mode="json"),
        "messages": [
            MessageResponse.model_validate(item, from_attributes=True).model_dump(mode="json")
            for item in result.messages
        ],
        "has_more": result.has_more,
        "next_before_id": result.next_before_id,
    }
    return success_response(payload)


@router.delete(
    "/aichat/conversations/by-character/{character_id}/messages",
    response_model=ApiSuccessResponse[ConversationClearResponse],
    summary="删除角色会话聊天记录",
)
async def clear_messages_by_character(
    character_id: int,
    channel: str = Query("chat", pattern="^(chat|live2d)$"),
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """清空当前用户与指定角色的会话消息。

    删除范围包含普通消息和对应的 merge_history，避免前端重新进入会话时拿到旧的
    分段回复记录。
    """
    result = await chat_flow_service.clear_conversation_messages(
        db=db,
        current_user=current_user,
        character_id=character_id,
        channel=channel,
    )
    payload = {
        "conversation": (
            ConversationResponse.model_validate(
                result.conversation,
                from_attributes=True,
            ).model_dump(mode="json")
            if result.conversation is not None
            else None
        ),
        "deleted_message_count": result.deleted_message_count,
        "deleted_merge_history_count": result.deleted_merge_history_count,
    }
    return success_response(payload)


__all__ = [
    "clear_messages_by_character",
    "get_messages_by_character",
    "router",
]
