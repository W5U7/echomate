from __future__ import annotations

from datetime import datetime, timezone
from typing import cast

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ForbiddenError, NotFoundError
from app.crud.character import assert_character_owned
from app.crud.conversation import get_conversation_by_user_character
from app.memory.inspection import (
    build_memory_snapshot,
    get_memory_record,
    normalize_memory_type,
    serialize_explicit_note,
    serialize_memory_record,
    serialize_relationship_event,
    serialize_user_profile_fact,
    set_memory_status,
)
from app.memory.repository import MemoryRepository
from app.memory.review_service import MemoryReviewService
from app.models.enums import MemoryRecordStatus
from app.models.memory import ExplicitNote, RelationshipEvent, UserProfileFact
from app.schemas.memory_model import (
    CharacterMemorySnapshotResponse,
    ExplicitNoteDeleteResponse,
    ExplicitNoteResponse,
    MemoryStatusUpdateResponse,
    RelationshipEventDeleteResponse,
    RelationshipEventResponse,
    UserProfileFactDeleteResponse,
    UserProfileFactResponse,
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
    await assert_character_owned(db=db, user_id=user_id, character_id=character_id)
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

    if normalized_type == "user_profile_fact" and status == MemoryRecordStatus.ACTIVE:
        await MemoryReviewService(repository=repo).contradict_conflicting_profile_fact(
            db=db,
            fact=cast(UserProfileFact, record),
        )

    if normalized_type == "relationship_event" and status == MemoryRecordStatus.ACTIVE:
        event = cast(RelationshipEvent, record)
        event.confirmed = True
        event.confirmed_at = datetime.now(timezone.utc)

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


async def update_user_profile_fact(
    *,
    db: AsyncSession,
    user_id: int,
    fact_id: int,
    updates: dict[str, object],
    repository: MemoryRepository | None = None,
) -> UserProfileFactResponse:
    """校验归属并编辑用户画像事实的可编辑字段。"""
    repo = repository or MemoryRepository()
    fact = await _get_owned_user_profile_fact(db, repo, user_id=user_id, fact_id=fact_id)

    updated = await repo.update_user_profile_fact(
        db,
        fact=fact,
        updates=updates,
    )
    if updated.status == MemoryRecordStatus.ACTIVE:
        await MemoryReviewService(repository=repo).contradict_conflicting_profile_fact(
            db=db,
            fact=updated,
        )
    await db.refresh(updated)
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return UserProfileFactResponse.model_validate(
        {"fact": serialize_user_profile_fact(updated)}
    )


async def delete_user_profile_fact(
    *,
    db: AsyncSession,
    user_id: int,
    fact_id: int,
    repository: MemoryRepository | None = None,
) -> UserProfileFactDeleteResponse:
    """校验归属并永久删除用户画像事实。"""
    repo = repository or MemoryRepository()
    fact = await _get_owned_user_profile_fact(db, repo, user_id=user_id, fact_id=fact_id)

    await repo.delete_user_profile_fact(db, fact=fact)
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return UserProfileFactDeleteResponse(result="deleted", fact_id=fact_id)


async def update_explicit_note(
    *,
    db: AsyncSession,
    user_id: int,
    note_id: int,
    updates: dict[str, object],
    repository: MemoryRepository | None = None,
) -> ExplicitNoteResponse:
    """校验归属并编辑显式笔记的可编辑字段。"""
    repo = repository or MemoryRepository()
    note = await _get_owned_explicit_note(db, repo, user_id=user_id, note_id=note_id)

    updated = await repo.update_explicit_note(
        db,
        note=note,
        updates=updates,
    )
    await db.refresh(updated)
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return ExplicitNoteResponse.model_validate(
        {"note": serialize_explicit_note(updated)}
    )


async def delete_explicit_note(
    *,
    db: AsyncSession,
    user_id: int,
    note_id: int,
    repository: MemoryRepository | None = None,
) -> ExplicitNoteDeleteResponse:
    """校验归属并永久删除显式笔记。"""
    repo = repository or MemoryRepository()
    note = await _get_owned_explicit_note(db, repo, user_id=user_id, note_id=note_id)

    await repo.delete_explicit_note(db, note=note)
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return ExplicitNoteDeleteResponse(result="deleted", note_id=note_id)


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


async def _get_owned_user_profile_fact(
    db: AsyncSession,
    repository: MemoryRepository,
    *,
    user_id: int,
    fact_id: int,
) -> UserProfileFact:
    fact = await repository.get_user_profile_fact_by_id(db, fact_id=fact_id)
    if fact is None:
        raise NotFoundError("User profile fact not found", code="USER_PROFILE_FACT_NOT_FOUND")
    if int(fact.user_id) != user_id:
        raise ForbiddenError(
            "Cannot access another user's profile fact",
            code="MEMORY_USER_FORBIDDEN",
        )
    return fact


async def _get_owned_explicit_note(
    db: AsyncSession,
    repository: MemoryRepository,
    *,
    user_id: int,
    note_id: int,
) -> ExplicitNote:
    note = await repository.get_explicit_note_by_id(db, note_id=note_id)
    if note is None:
        raise NotFoundError("Explicit note not found", code="EXPLICIT_NOTE_NOT_FOUND")
    if int(note.user_id) != user_id:
        raise ForbiddenError(
            "Cannot access another user's explicit note",
            code="MEMORY_USER_FORBIDDEN",
        )
    return note


__all__ = [
    "delete_explicit_note",
    "delete_relationship_event",
    "delete_user_profile_fact",
    "get_character_memory_snapshot",
    "update_explicit_note",
    "update_memory_status",
    "update_relationship_event",
    "update_user_profile_fact",
]
