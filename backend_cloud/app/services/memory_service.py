from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ForbiddenError, NotFoundError
from app.crud.character import get_owned_character
from app.crud.conversation import get_conversation_by_user_character
from app.memory.inspection import (
    build_memory_snapshot,
    get_memory_record,
    normalize_memory_type,
    serialize_memory_record,
    serialize_relationship_event,
    set_memory_status,
)
from app.memory.repository import MemoryRepository
from app.models.enums import MemoryRecordStatus
from app.models.memory import RelationshipEvent
from app.schemas.memory_model import (
    CharacterMemorySnapshotResponse,
    MemoryStatusUpdateResponse,
    RelationshipEventDeleteResponse,
    RelationshipEventResponse,
)


async def get_character_memory_snapshot(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    limit: int = 100,
    repository: MemoryRepository | None = None,
) -> CharacterMemorySnapshotResponse:
    """Build the complete memory snapshot after ownership validation."""
    await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    repo = repository or MemoryRepository()
    conversation = await get_conversation_by_user_character(
        db=db,
        user_id=user_id,
        character_id=character_id,
    )
    summary = None
    if conversation is not None:
        summary = await repo.get_conversation_summary(
            db,
            conversation_id=conversation.id,
        )

    snapshot = await build_memory_snapshot(
        db=db,
        repository=repo,
        user_id=user_id,
        character_id=character_id,
        conversation_id=conversation.id if conversation is not None else None,
        conversation_summary=summary,
        limit=limit,
    )
    return CharacterMemorySnapshotResponse.model_validate(snapshot)


async def update_memory_status(
    *,
    db: AsyncSession,
    user_id: int,
    memory_type: str,
    memory_id: int,
    status: MemoryRecordStatus,
    repository: MemoryRepository | None = None,
) -> MemoryStatusUpdateResponse:
    """Validate ownership and persist one memory record status transition."""
    repo = repository or MemoryRepository()
    normalized_type = normalize_memory_type(memory_type)
    record = await get_memory_record(
        db=db,
        repository=repo,
        memory_type=normalized_type,
        memory_id=memory_id,
    )
    if record is None:
        raise NotFoundError("Memory record not found", code="MEMORY_RECORD_NOT_FOUND")
    if int(record.user_id) != user_id:
        raise ForbiddenError(
            "Cannot access another user's memory",
            code="MEMORY_USER_FORBIDDEN",
        )

    updated = await set_memory_status(
        db=db,
        repository=repo,
        memory_type=normalized_type,
        record=record,
        status=status,
    )
    await db.refresh(updated)
    record_payload = serialize_memory_record(normalized_type, updated)
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return MemoryStatusUpdateResponse.model_validate(
        {
            "memory_type": normalized_type,
            "record": record_payload,
        }
    )


async def update_relationship_event(
    *,
    db: AsyncSession,
    user_id: int,
    event_id: int,
    updates: dict[str, object],
    repository: MemoryRepository | None = None,
) -> RelationshipEventResponse:
    """校验归属并编辑关系事件的可编辑字段。"""
    repo = repository or MemoryRepository()
    event = await _get_owned_relationship_event(db, repo, user_id=user_id, event_id=event_id)

    updated = await repo.update_relationship_event(
        db,
        event=event,
        updates=updates,
    )
    await db.refresh(updated)
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return RelationshipEventResponse.model_validate(
        {"event": serialize_relationship_event(updated)}
    )


async def delete_relationship_event(
    *,
    db: AsyncSession,
    user_id: int,
    event_id: int,
    repository: MemoryRepository | None = None,
) -> RelationshipEventDeleteResponse:
    """校验归属并永久删除关系事件。"""
    repo = repository or MemoryRepository()
    event = await _get_owned_relationship_event(db, repo, user_id=user_id, event_id=event_id)

    await repo.delete_relationship_event(db, event=event)
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return RelationshipEventDeleteResponse(result="deleted", event_id=event_id)


async def _get_owned_relationship_event(
    db: AsyncSession,
    repository: MemoryRepository,
    *,
    user_id: int,
    event_id: int,
) -> RelationshipEvent:
    event = await repository.get_relationship_event_by_id(db, event_id=event_id)
    if event is None:
        raise NotFoundError("Relationship event not found", code="RELATIONSHIP_EVENT_NOT_FOUND")
    if int(event.user_id) != user_id:
        raise ForbiddenError(
            "Cannot access another user's relationship event",
            code="MEMORY_USER_FORBIDDEN",
        )
    return event


__all__ = [
    "get_character_memory_snapshot",
    "update_memory_status",
    "delete_relationship_event",
    "update_relationship_event",
]
