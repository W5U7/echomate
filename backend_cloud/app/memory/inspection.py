from __future__ import annotations

from datetime import datetime
from typing import cast

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ValidationError
from app.memory.repository import MemoryRepository
from app.models.enums import MemoryRecordStatus
from app.models.memory import ConversationSummary, ExplicitNote, RelationshipEvent, UserProfileFact


MEMORY_STATUSES = (
    MemoryRecordStatus.ACTIVE,
    MemoryRecordStatus.CANDIDATE,
    MemoryRecordStatus.ARCHIVED,
    MemoryRecordStatus.CONTRADICTED,
)

MemoryRecord = UserProfileFact | RelationshipEvent | ExplicitNote


async def build_memory_snapshot(
    *,
    db: AsyncSession,
    repository: MemoryRepository,
    user_id: int,
    character_id: int,
    conversation_id: int | None,
    conversation_summary: ConversationSummary | None,
    limit: int,
) -> dict[str, object]:
    """组装 Debug 页面使用的角色记忆快照。"""
    safe_limit = min(max(int(limit), 1), 200)
    user_profile_facts: dict[str, list[dict[str, object]]] = {}
    relationship_events: dict[str, list[dict[str, object]]] = {}
    explicit_notes: dict[str, list[dict[str, object]]] = {}

    grouped_loader = getattr(repository, "list_grouped_by_status", None)
    if callable(grouped_loader) and hasattr(db, "execute"):
        fact_groups = await grouped_loader(
            db,
            model=UserProfileFact,
            user_id=user_id,
            character_id=character_id,
            limit_per_status=safe_limit,
        )
        event_groups = await grouped_loader(
            db,
            model=RelationshipEvent,
            user_id=user_id,
            character_id=character_id,
            limit_per_status=safe_limit,
        )
        note_groups = await grouped_loader(
            db,
            model=ExplicitNote,
            user_id=user_id,
            character_id=character_id,
            limit_per_status=safe_limit,
        )
        for status in MEMORY_STATUSES:
            user_profile_facts[status.value] = [
                serialize_user_profile_fact(cast(UserProfileFact, row))
                for row in fact_groups.get(status, [])
            ]
            relationship_events[status.value] = [
                serialize_relationship_event(cast(RelationshipEvent, row))
                for row in event_groups.get(status, [])
            ]
            explicit_notes[status.value] = [
                serialize_explicit_note(cast(ExplicitNote, row))
                for row in note_groups.get(status, [])
            ]
    else:
        for status in MEMORY_STATUSES:
            user_profile_facts[status.value] = [
                serialize_user_profile_fact(row)
                for row in await repository.list_user_profile_facts_by_status(
                    db,
                    user_id=user_id,
                    character_id=character_id,
                    status=status,
                    limit=safe_limit,
                )
            ]
            relationship_events[status.value] = [
                serialize_relationship_event(row)
                for row in await repository.list_relationship_events_by_status(
                    db,
                    user_id=user_id,
                    character_id=character_id,
                    status=status,
                    limit=safe_limit,
                )
            ]
            explicit_notes[status.value] = [
                serialize_explicit_note(row)
                for row in await repository.list_explicit_notes_by_status(
                    db,
                    user_id=user_id,
                    character_id=character_id,
                    status=status,
                    limit=safe_limit,
                )
            ]

    return {
        "user_id": user_id,
        "character_id": character_id,
        "conversation_id": conversation_id,
        "user_profile_facts": user_profile_facts,
        "relationship_events": relationship_events,
        "explicit_notes": explicit_notes,
        "conversation_summary": (
            serialize_conversation_summary(conversation_summary)
            if conversation_summary is not None
            else None
        ),
    }


def normalize_memory_type(memory_type: str) -> str:
    """规范化并校验外部传入的记忆类型。"""
    normalized = memory_type.strip().lower()
    valid_types = {"user_profile_fact", "relationship_event", "explicit_note"}
    if normalized not in valid_types:
        raise ValidationError("Invalid memory type", code="INVALID_MEMORY_TYPE")
    return normalized


async def get_memory_record(
    *,
    db: AsyncSession,
    repository: MemoryRepository,
    memory_type: str,
    memory_id: int,
) -> MemoryRecord | None:
    """按记忆类型和主键读取具体记忆记录。"""
    if memory_type == "user_profile_fact":
        return await repository.get_user_profile_fact_by_id(db, fact_id=memory_id)
    if memory_type == "relationship_event":
        return await repository.get_relationship_event_by_id(db, event_id=memory_id)
    if memory_type == "explicit_note":
        return await repository.get_explicit_note_by_id(db, note_id=memory_id)
    raise ValidationError("Invalid memory type", code="INVALID_MEMORY_TYPE")


async def set_memory_status(
    *,
    db: AsyncSession,
    repository: MemoryRepository,
    memory_type: str,
    record: MemoryRecord,
    status: MemoryRecordStatus,
) -> MemoryRecord:
    """按记忆类型更新具体记录的审核状态。"""
    if memory_type == "user_profile_fact":
        return await repository.set_user_profile_fact_status(
            db,
            fact=cast(UserProfileFact, record),
            status=status,
        )
    if memory_type == "relationship_event":
        return await repository.set_relationship_event_status(
            db,
            event=cast(RelationshipEvent, record),
            status=status,
        )
    if memory_type == "explicit_note":
        return await repository.set_explicit_note_status(
            db,
            note=cast(ExplicitNote, record),
            status=status,
        )
    raise ValidationError("Invalid memory type", code="INVALID_MEMORY_TYPE")


def serialize_memory_record(
    memory_type: str,
    record: MemoryRecord,
) -> dict[str, object]:
    """按记忆类型序列化具体记录。"""
    if memory_type == "user_profile_fact":
        return serialize_user_profile_fact(cast(UserProfileFact, record))
    if memory_type == "relationship_event":
        return serialize_relationship_event(cast(RelationshipEvent, record))
    if memory_type == "explicit_note":
        return serialize_explicit_note(cast(ExplicitNote, record))
    raise ValidationError("Invalid memory type", code="INVALID_MEMORY_TYPE")


def serialize_user_profile_fact(row: UserProfileFact) -> dict[str, object]:
    """序列化用户画像事实记录。"""
    return {
        "id": row.id,
        "user_id": row.user_id,
        "character_id": row.character_id,
        "fact_type": row.fact_type,
        "content": row.content,
        "normalized_value": row.normalized_value,
        "source_message_ids": row.source_message_ids,
        "confidence": row.confidence,
        "salience": row.salience,
        "status": row.status.value,
        "expires_at": _isoformat(row.expires_at),
        "created_at": _isoformat(row.created_at),
        "updated_at": _isoformat(row.updated_at),
    }


def serialize_relationship_event(row: RelationshipEvent) -> dict[str, object]:
    """序列化关系事件记录。"""
    return {
        "id": row.id,
        "user_id": row.user_id,
        "character_id": row.character_id,
        "conversation_id": row.conversation_id,
        "event_type": row.event_type,
        "content": row.content,
        "event_date": _isoformat(row.event_date),
        "source_message_ids": row.source_message_ids,
        "title": row.title,
        "confirmed": row.confirmed,
        "confirmed_at": _isoformat(row.confirmed_at),
        "impact_scope": row.impact_scope,
        "topic_tags": row.topic_tags,
        "confidence": row.confidence,
        "salience": row.salience,
        "status": row.status.value,
        "created_at": _isoformat(row.created_at),
        "updated_at": _isoformat(row.updated_at),
    }


def serialize_explicit_note(row: ExplicitNote) -> dict[str, object]:
    """序列化显式笔记记录。"""
    return {
        "id": row.id,
        "user_id": row.user_id,
        "character_id": row.character_id,
        "conversation_id": row.conversation_id,
        "content": row.content,
        "note_type": row.note_type,
        "source_message_id": row.source_message_id,
        "status": row.status.value,
        "created_at": _isoformat(row.created_at),
        "updated_at": _isoformat(row.updated_at),
    }


def serialize_conversation_summary(summary: ConversationSummary) -> dict[str, object]:
    """序列化会话摘要记录。"""
    return {
        "id": summary.id,
        "conversation_id": summary.conversation_id,
        "user_id": summary.user_id,
        "character_id": summary.character_id,
        "summary_text": summary.summary_text,
        "open_threads": summary.open_threads,
        "last_message_id": summary.last_message_id,
        "covered_message_ids": summary.covered_message_ids,
        "token_estimate": summary.token_estimate,
        "created_at": _isoformat(summary.created_at),
        "updated_at": _isoformat(summary.updated_at),
    }


def _isoformat(value: datetime | None) -> str | None:
    """将可空时间转换为 ISO 字符串。"""
    return value.isoformat() if value is not None else None
