"""普通用户消息持久化与 Redis 合并窗口入队用例（含桌宠气泡单写接续注入）。"""

from __future__ import annotations

from collections.abc import Callable
import logging

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


logger = logging.getLogger(__name__)

from app.conversation.application._transaction import reload_conversation_or_raise
from app.conversation.application.results import QueueMessageResult
from app.conversation.contracts import ConversationDTO, MessageDTO
from app.core.errors import NotFoundError
from app.crud.character import assert_character_owned, get_profile_by_character_id
from app.crud.conversation import (
    DEFAULT_CONVERSATION_CHANNEL,
    LIVE2D_CONVERSATION_CHANNEL,
    create_message,
    get_or_create_conversation,
    update_conversation_last_message,
)
from app.contracts.message import MessageWindowCache
from app.message.public import InboundMessageFactory
from app.models.chat import Conversation, MergeHistory, Message
from app.models.enums import MessageSenderType
from app.screen_observation.public import get_screen_observation_analysis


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
    reply_to_proactive_message_id: int | None = None,
    observation_id: str | None = None,
) -> QueueMessageResult:
    """落库并提交用户消息后，再写入 Redis 合并窗口，避免未提交数据被 worker 读到或产生幽灵队列项。"""
    await assert_character_owned(db=db, user_id=user_id, character_id=character_id)
    conversation, _ = await get_or_create_conversation(
        db=db,
        user_id=user_id,
        character_id=character_id,
        channel=DEFAULT_CONVERSATION_CHANNEL,
    )

    effective_raw_text = raw_text
    if reply_to_proactive_message_id is not None and isinstance(raw_text, str) and raw_text.strip():
        handoff_header = await _resolve_proactive_handoff_header(
            db=db,
            user_id=user_id,
            character_id=character_id,
            proactive_message_id=reply_to_proactive_message_id,
            observation_id=observation_id,
        )
        effective_raw_text = f"{handoff_header}\n{raw_text.strip()}"

    effective_trace_id = trace_id_normalizer(trace_id)
    command = message_factory.create(
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation.id,
        raw_text=effective_raw_text,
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


async def _resolve_proactive_handoff_header(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    proactive_message_id: int,
    observation_id: str | None,
) -> str:
    """单向校验归属并构建一次性的桌宠气泡续聊引用头（零跨通道循环依赖）。"""
    stmt = (
        select(Message, Conversation)
        .join(Conversation, Message.conversation_id == Conversation.id)
        .where(
            Message.id == proactive_message_id,
            Message.sender_type == MessageSenderType.ASSISTANT,
            Conversation.user_id == user_id,
            Conversation.character_id == character_id,
            Conversation.channel == LIVE2D_CONVERSATION_CHANNEL,
        )
        .limit(1)
    )
    row = (await db.execute(stmt)).first()
    if row is None:
        raise NotFoundError(
            "Proactive message not found",
            code="PROACTIVE_MESSAGE_NOT_FOUND",
        )
    proactive_message: Message = row[0]
    bubble_text = " ".join((proactive_message.content or "").split()).strip()[:160]

    scene_parts: list[str] = []
    if observation_id:
        obs = await get_screen_observation_analysis(
            db,
            user_id=user_id,
            observation_id=observation_id,
        )
        if obs is not None and int(obs.character_id) == int(character_id):
            if getattr(obs, "app_name", None):
                scene_parts.append(str(obs.app_name).strip()[:60])
            if obs.summary:
                scene_parts.append(" ".join(obs.summary.split()).strip()[:120])
            if getattr(obs, "visual_evidence", None):
                scene_parts.append(" ".join(str(obs.visual_evidence).split()).strip()[:120])

    if not scene_parts and proactive_message.merge_history_id is not None:
        mh_stmt = (
            select(MergeHistory.merged_user_content)
            .where(MergeHistory.id == proactive_message.merge_history_id)
            .limit(1)
        )
        merged_scene = (await db.execute(mh_stmt)).scalars().first()
        if isinstance(merged_scene, str) and merged_scene.strip():
            scene_parts.append(" ".join(merged_scene.split()).strip()[:140])

    if scene_parts:
        scene_label = " · ".join(scene_parts)
        return f'[引用桌宠刚才的屏幕提示（{scene_label}）: "{bubble_text}"]'
    return f'[引用桌宠刚才的主动提示: "{bubble_text}"]'
