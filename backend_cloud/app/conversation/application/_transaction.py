"""会话应用用例共享的事务与提交后重载辅助。"""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.crud.conversation import get_conversation_by_id
from app.models.chat import Conversation


async def commit_or_rollback(db: AsyncSession) -> None:
    """提交当前事务，提交失败时回滚并透传异常。"""
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise


async def reload_conversation_or_raise(*, db: AsyncSession, conversation_id: int) -> Conversation:
    """提交后重新读取会话，读取失败表示数据状态异常。"""
    conversation = await get_conversation_by_id(db=db, conversation_id=conversation_id)
    if conversation is None:
        raise AppError(
            "Conversation missing after commit",
            code="CONVERSATION_RELOAD_FAILED",
            details={"conversation_id": conversation_id},
            status_code=500,
        )
    return conversation
