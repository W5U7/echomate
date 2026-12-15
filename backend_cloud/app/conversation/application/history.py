"""会话创建、历史分页和清空应用用例。"""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.conversation.application._transaction import (
    commit_or_rollback,
    reload_conversation_or_raise,
)
from app.conversation.application.results import (
    ClearConversationMessagesResult,
    ConversationMessagesResult,
)
from app.conversation.contracts import ConversationDTO, MessageDTO
from app.crud.character import get_owned_character
from app.crud.conversation import (
    DEFAULT_CONVERSATION_CHANNEL,
    clear_messages_and_merge_history_by_conversation,
    get_conversation_by_user_character,
    get_or_create_conversation,
    list_messages_by_conversation,
)
from app.models.chat import Conversation


async def get_or_create_character_conversation(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    channel: str = DEFAULT_CONVERSATION_CHANNEL,
) -> Conversation:
    """校验角色归属，并确保当前用户和角色之间存在会话。"""
    await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    conversation, created = await get_or_create_conversation(
        db=db,
        user_id=user_id,
        character_id=character_id,
        channel=channel,
    )
    if created:
        await commit_or_rollback(db)
        conversation = await reload_conversation_or_raise(db=db, conversation_id=conversation.id)
    return conversation


async def get_conversation_messages(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    limit: int,
    before_id: int | None = None,
    channel: str = DEFAULT_CONVERSATION_CHANNEL,
) -> ConversationMessagesResult:
    """读取聊天面板初始化所需的会话和最近消息。"""
    conversation = await get_or_create_character_conversation(
        db=db,
        user_id=user_id,
        character_id=character_id,
        channel=channel,
    )
    messages, has_more = await list_messages_by_conversation(
        db=db,
        conversation_id=conversation.id,
        limit=limit,
        before_id=before_id,
    )
    next_before_id = messages[0].id if has_more and messages else None
    return ConversationMessagesResult(
        conversation=ConversationDTO.from_source(conversation),
        messages=[MessageDTO.from_source(message) for message in messages],
        has_more=has_more,
        next_before_id=next_before_id,
    )


async def clear_conversation_messages(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    channel: str = DEFAULT_CONVERSATION_CHANNEL,
) -> ClearConversationMessagesResult:
    """清空当前角色会话里的消息和合并历史。"""
    await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    conversation = await get_conversation_by_user_character(
        db=db,
        user_id=user_id,
        character_id=character_id,
        channel=channel,
    )
    if conversation is None:
        return ClearConversationMessagesResult(
            conversation=None,
            deleted_message_count=0,
            deleted_merge_history_count=0,
        )

    deleted_message_count, deleted_merge_history_count = await clear_messages_and_merge_history_by_conversation(
        db=db,
        conversation_id=conversation.id,
    )
    conversation.last_message_content = None
    conversation.last_message_at = None
    conversation.context_compressed_at = None
    await commit_or_rollback(db)
    conversation = await reload_conversation_or_raise(db=db, conversation_id=conversation.id)
    return ClearConversationMessagesResult(
        conversation=ConversationDTO.from_source(conversation),
        deleted_message_count=deleted_message_count,
        deleted_merge_history_count=deleted_merge_history_count,
    )
