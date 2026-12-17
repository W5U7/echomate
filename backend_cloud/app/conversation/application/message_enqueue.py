"""普通用户消息持久化与 Redis 合并窗口入队用例。"""

from __future__ import annotations

from collections.abc import Callable
import logging

from sqlalchemy.ext.asyncio import AsyncSession


logger = logging.getLogger(__name__)

from app.conversation.application._transaction import reload_conversation_or_raise
from app.conversation.application.results import QueueMessageResult
from app.conversation.contracts import ConversationDTO, MessageDTO
from app.crud.character import get_owned_character, get_profile_by_character_id
from app.crud.conversation import (
    DEFAULT_CONVERSATION_CHANNEL,
    create_message,
    get_or_create_conversation,
    update_conversation_last_message,
)
from app.contracts.message import MessageWindowCache
from app.message.public import InboundMessageFactory
from app.models.enums import MessageSenderType


async def enqueue_user_message(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    raw_text: str,
    trace_id: str | None,
    message_factory: InboundMessageFactory,
    window_cache: MessageWindowCache,
    trace_id_normalizer: Callable[[str | None], str],
    merge_window_resolver: Callable[[object | None], int],
) -> QueueMessageResult:
    """落库并提交用户消息后，再写入 Redis 合并窗口，避免未提交数据被 worker 读到或产生幽灵队列项。"""
    await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    conversation, _ = await get_or_create_conversation(
        db=db,
        user_id=user_id,
        character_id=character_id,
        channel=DEFAULT_CONVERSATION_CHANNEL,
    )

    effective_trace_id = trace_id_normalizer(trace_id)
    command = message_factory.create(
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation.id,
        raw_text=raw_text,
        trace_id=effective_trace_id,
    )

    profile = await get_profile_by_character_id(db=db, character_id=character_id)
    reply_strategy = profile.reply_strategy if profile is not None else None
    merge_window_seconds = merge_window_resolver(reply_strategy)

    user_message = await create_message(
        db=db,
        conversation_id=conversation.id,
        sender_type=MessageSenderType.USER,
        content=command.normalized_text,
        message_group_type="raw_user",
    )
    command.user_message_id = user_message.id
    update_conversation_last_message(conversation, command.normalized_text)

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    try:
        enqueue_result = await window_cache.enqueue(
            command,
            window_seconds=merge_window_seconds,
        )
    except Exception:
        logger.exception(
            "Failed to enqueue committed user message into Redis window "
            "conversation_id=%s user_message_id=%s trace_id=%s",
            conversation.id,
            user_message.id,
            effective_trace_id,
        )
        raise

    conversation = await reload_conversation_or_raise(db=db, conversation_id=conversation.id)
    return QueueMessageResult(
        conversation=ConversationDTO.from_source(conversation),
        user_message=MessageDTO.from_source(user_message),
        queued_count=enqueue_result.queued_count,
        merge_window_seconds=merge_window_seconds,
        request_id=command.request_id,
        trace_id=effective_trace_id,
    )
