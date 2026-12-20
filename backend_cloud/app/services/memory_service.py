"""长期记忆查询与统一管理应用服务（character_memories + 独立 conversation_summaries）。"""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ForbiddenError, NotFoundError, ValidationError
from app.crud.character import assert_character_owned
from app.crud.conversation import DEFAULT_CONVERSATION_CHANNEL, get_conversation_by_user_character
from app.memory.repository import MemoryRepository
from app.memory.types import MemoryCategory
from app.models.memory import CharacterMemory, ConversationSummary
from app.schemas.memory_model import (
    CharacterMemoryDeleteResponse,
    CharacterMemoryItem,
    CharacterMemoryResponse,
    CharacterMemorySnapshotResponse,
    ConversationSummaryItem,
)


async def get_character_memory_snapshot(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    limit: int = 100,
    category: MemoryCategory | None = None,
    repository: MemoryRepository | None = None,
) -> CharacterMemorySnapshotResponse:
    """校验角色归属后返回该角色的统一长期记忆列表及当前会话滚动摘要。"""
    await assert_character_owned(db=db, user_id=user_id, character_id=character_id)
    repo = repository or MemoryRepository()
    rows = await repo.list_character_memories(
        db,
        user_id=user_id,
        character_id=character_id,
        limit=limit,
        category=category,
    )
    conversation = await get_conversation_by_user_character(
        db=db,
        user_id=user_id,
        character_id=character_id,
        channel=DEFAULT_CONVERSATION_CHANNEL,
    )
    summary: ConversationSummary | None = None
    if conversation is not None:
        summary = await repo.get_conversation_summary(
            db,
            conversation_id=conversation.id,
        )
    return CharacterMemorySnapshotResponse(
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation.id if conversation is not None else None,
        memories=[_serialize_memory(row) for row in rows],
        conversation_summary=_serialize_summary(summary) if summary is not None else None,
    )


async def create_character_memory(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    category: MemoryCategory,
    content: str,
    pinned: bool = False,
    repository: MemoryRepository | None = None,
) -> CharacterMemoryResponse:
    """为用户指定角色手动新增一条长期记忆。"""
    await assert_character_owned(db=db, user_id=user_id, character_id=character_id)
    repo = repository or MemoryRepository()
    conversation = await get_conversation_by_user_character(
        db=db,
        user_id=user_id,
        character_id=character_id,
        channel=DEFAULT_CONVERSATION_CHANNEL,
    )
    try:
        record = await repo.create_character_memory(
            db,
            user_id=user_id,
            character_id=character_id,
            conversation_id=conversation.id if conversation is not None else None,
            category=category,
            content=content,
            pinned=pinned,
            locked_by_user=True,
            salience=80 if pinned else 70,
        )
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return CharacterMemoryResponse(memory=_serialize_memory(record))


async def update_character_memory(
    *,
    db: AsyncSession,
    user_id: int,
    memory_id: int,
    updates: dict[str, object],
    repository: MemoryRepository | None = None,
) -> CharacterMemoryResponse:
    """编辑当前用户拥有的单条记忆（支持修改内容、分类与置顶状态）。"""
    if not updates:
        raise ValidationError("至少提供一个待更新字段", code="EMPTY_MEMORY_UPDATE")
    if any(value is None for value in updates.values()):
        raise ValidationError("更新字段不能为 null", code="INVALID_MEMORY_UPDATE")
    repo = repository or MemoryRepository()
    record = await _get_owned_memory(db, repo, user_id=user_id, memory_id=memory_id)
    has_content_update = updates.get("content") is not None
    try:
        updated = await repo.update_character_memory(
            db,
            memory=record,
            content=updates.get("content") if has_content_update else None,  # type: ignore[arg-type]
            category=updates.get("category") if "category" in updates else None,  # type: ignore[arg-type]
            pinned=updates.get("pinned") if "pinned" in updates else None,  # type: ignore[arg-type]
            locked_by_user=True if has_content_update else None,
        )
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return CharacterMemoryResponse(memory=_serialize_memory(updated))


async def delete_character_memory(
    *,
    db: AsyncSession,
    user_id: int,
    memory_id: int,
    repository: MemoryRepository | None = None,
) -> CharacterMemoryDeleteResponse:
    """永久删除当前用户拥有的单条长期记忆。"""
    repo = repository or MemoryRepository()
    record = await _get_owned_memory(db, repo, user_id=user_id, memory_id=memory_id)
    try:
        await repo.delete_character_memory(db, memory=record)
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return CharacterMemoryDeleteResponse(result="deleted", memory_id=memory_id)


async def _get_owned_memory(
    db: AsyncSession,
    repository: MemoryRepository,
    *,
    user_id: int,
    memory_id: int,
) -> CharacterMemory:
    record = await repository.get_character_memory_by_id(db, memory_id=memory_id)
    if record is None:
        raise NotFoundError("记忆记录不存在", code="MEMORY_RECORD_NOT_FOUND")
    if int(record.user_id) != int(user_id):
        raise ForbiddenError("无权操作该记忆记录", code="MEMORY_RECORD_FORBIDDEN")
    return record


def _serialize_memory(record: CharacterMemory) -> CharacterMemoryItem:
    category = record.category if record.category in {"profile", "event", "note"} else "profile"
    return CharacterMemoryItem(
        id=int(record.id),
        user_id=int(record.user_id),
        character_id=int(record.character_id),
        conversation_id=int(record.conversation_id) if record.conversation_id is not None else None,
        category=category,  # type: ignore[arg-type]
        content=record.content,
        pinned=bool(record.pinned),
        salience=int(record.salience or 60),
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


def _serialize_summary(record: ConversationSummary) -> ConversationSummaryItem:
    return ConversationSummaryItem(
        id=int(record.id),
        conversation_id=int(record.conversation_id),
        user_id=int(record.user_id),
        character_id=int(record.character_id),
        summary_text=record.summary_text,
        token_estimate=int(record.token_estimate or 0),
        created_at=record.created_at,
        updated_at=record.updated_at,
    )


__all__ = [
    "create_character_memory",
    "delete_character_memory",
    "get_character_memory_snapshot",
    "update_character_memory",
]
