from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.chat import Conversation, MergeHistory, Message
from app.models.enums import ConversationChannel, MessageSenderType
from app.models.memory import ConversationSummary


DEFAULT_CONVERSATION_CHANNEL = ConversationChannel.CHAT.value
LIVE2D_CONVERSATION_CHANNEL = ConversationChannel.LIVE2D.value
SUPPORTED_CONVERSATION_CHANNELS = {
    ConversationChannel.CHAT.value,
    ConversationChannel.LIVE2D.value,
}


def normalize_conversation_channel(channel: str | ConversationChannel | None) -> str:
    """规范化会话频道，未知值回到默认主聊天频道。"""
    value = str(channel or DEFAULT_CONVERSATION_CHANNEL).strip().lower()
    if value in SUPPORTED_CONVERSATION_CHANNELS:
        return value
    return DEFAULT_CONVERSATION_CHANNEL


async def get_conversation_by_id(
    db: AsyncSession,
    *,
    conversation_id: int,
) -> Conversation | None:
    """按会话 ID 读取会话。"""
    stmt = select(Conversation).where(Conversation.id == conversation_id)
    result = await db.execute(stmt)
    if result is None:
        return None
    return result.scalars().first()


async def lock_conversation_for_update(
    db: AsyncSession,
    *,
    conversation_id: int,
) -> Conversation | None:
    """对单条会话加行锁，串行化同一会话内的 turn_index 分配与落库。"""
    if not callable(getattr(db, "execute", None)):
        return None
    stmt = (
        select(Conversation)
        .where(Conversation.id == conversation_id)
        .with_for_update()
    )
    result = await db.execute(stmt)
    if result is None:
        return None
    return result.scalars().first()


async def get_conversation_by_user_character(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    channel: str | ConversationChannel | None = DEFAULT_CONVERSATION_CHANNEL,
) -> Conversation | None:
    """读取用户、角色和频道唯一确定的会话。"""
    normalized_channel = normalize_conversation_channel(channel)
    stmt = select(Conversation).where(
        Conversation.user_id == user_id,
        Conversation.character_id == character_id,
        Conversation.channel == normalized_channel,
    )
    result = await db.execute(stmt)
    if result is None:
        return None
    return result.scalars().first()


async def get_or_create_conversation(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    channel: str | ConversationChannel | None = DEFAULT_CONVERSATION_CHANNEL,
) -> tuple[Conversation, bool]:
    """获取或创建指定频道会话，并返回是否为新建。"""
    normalized_channel = normalize_conversation_channel(channel)
    existing = await get_conversation_by_user_character(
        db=db,
        user_id=user_id,
        character_id=character_id,
        channel=normalized_channel,
    )
    if existing is not None:
        return existing, False

    conversation = Conversation(
        user_id=user_id,
        character_id=character_id,
        channel=normalized_channel,
    )

    nested = await db.begin_nested()
    try:
        db.add(conversation)
        await db.flush()
        await nested.commit()
        return conversation, True
    except IntegrityError:
        await nested.rollback()
        existing = await get_conversation_by_user_character(
            db=db,
            user_id=user_id,
            character_id=character_id,
            channel=normalized_channel,
        )
        if existing is not None:
            return existing, False
        raise


def update_conversation_last_message(conversation: Conversation, content: str) -> None:
    """更新会话列表展示用的最近消息内容和时间。"""
    conversation.last_message_content = content
    conversation.last_message_at = datetime.now(timezone.utc)


async def list_messages_by_conversation(
    db: AsyncSession,
    *,
    conversation_id: int,
    limit: int = 50,
    before_id: int | None = None,
) -> tuple[list[Message], bool]:
    """分页读取会话消息，并按时间正序返回当前页。"""
    safe_limit = min(max(limit, 1), 100)
    conditions = [Message.conversation_id == conversation_id]
    if before_id is not None:
        conditions.append(Message.id < before_id)

    stmt = (
        select(Message)
        .where(*conditions)
        .order_by(Message.id.desc())
        .limit(safe_limit + 1)
    )
    result = await db.execute(stmt)
    rows = list(result.scalars().all())
    has_more = len(rows) > safe_limit
    if has_more:
        rows = rows[:safe_limit]
    rows.reverse()
    return rows, has_more


async def clear_messages_and_merge_history_by_conversation(
    db: AsyncSession,
    *,
    conversation_id: int,
) -> tuple[int, int]:
    """清空指定会话的消息、合并历史与会话摘要，并返回删除数量。"""
    message_result = await db.execute(
        delete(Message).where(Message.conversation_id == conversation_id)
    )
    merge_history_result = await db.execute(
        delete(MergeHistory).where(MergeHistory.conversation_id == conversation_id)
    )
    await db.execute(
        delete(ConversationSummary).where(ConversationSummary.conversation_id == conversation_id)
    )
    return int(message_result.rowcount or 0), int(merge_history_result.rowcount or 0)


async def list_assistant_messages_by_merge_history_id(
    db: AsyncSession,
    *,
    merge_history_id: int,
) -> list[Message]:
    """按合并历史 ID 查询对应的 assistant 分片消息。"""
    stmt = (
        select(Message)
        .where(
            Message.merge_history_id == merge_history_id,
            Message.sender_type == MessageSenderType.ASSISTANT,
        )
        .order_by(Message.id.asc())
    )
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def create_message(
    db: AsyncSession,
    *,
    conversation_id: int,
    sender_type: MessageSenderType,
    content: str,
    emotion: str | None = None,
    merge_history_id: int | None = None,
    turn_sequence: int | None = None,
    message_group_type: str = "default",
) -> Message:
    """创建一条会话消息，支持关联 merge history 和分片序号。"""
    message = Message(
        conversation_id=conversation_id,
        sender_type=sender_type,
        content=content,
        emotion=emotion,
        merge_history_id=merge_history_id,
        turn_sequence=turn_sequence,
        message_group_type=message_group_type,
    )
    db.add(message)
    await db.flush()
    return message
