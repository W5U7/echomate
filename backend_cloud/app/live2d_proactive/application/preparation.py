"""Live2D 主动消息预检和生成共用的会话准备阶段。"""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.conversation.public import (
    commit_or_rollback,
    reload_conversation_or_raise,
)
from app.crud.character import assert_character_owned
from app.crud.conversation import LIVE2D_CONVERSATION_CHANNEL, get_or_create_conversation
from app.models.chat import Conversation


async def prepare_live2d_proactive_conversation(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
) -> Conversation:
    """按固定事务顺序准备 Live2D 会话并串行化同一角色的候选创建。"""
    await assert_character_owned(db=db, user_id=user_id, character_id=character_id)
    conversation, created = await get_or_create_conversation(
        db=db,
        user_id=user_id,
        character_id=character_id,
        channel=LIVE2D_CONVERSATION_CHANNEL,
    )
    if created:
        await commit_or_rollback(db)
        conversation = await reload_conversation_or_raise(
            db=db,
            conversation_id=conversation.id,
        )

    await assert_character_owned(
        db=db,
        user_id=user_id,
        character_id=character_id,
        for_update=True,
    )
    return conversation
