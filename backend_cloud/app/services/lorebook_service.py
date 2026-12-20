from __future__ import annotations

from pydantic import ValidationError as PydanticValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.contracts.runtime import CharacterRuntimeState
from app.core.errors import NotFoundError, ValidationError
from app.crud.character import assert_character_owned
from app.lorebook.matcher import LorebookMatcher
from app.lorebook.repository import LorebookRepository
from app.models.lorebook import LorebookEntry
from app.models.auth import User
from app.schemas.lorebook_model import (
    LorebookEntryCreateRequest,
    LorebookEntryDeleteResponse,
    LorebookEntryResponse,
    LorebookEntryUpdateRequest,
    LorebookPreviewEntryResponse,
    LorebookPreviewResponse,
)


async def list_lorebook_entries(
    *,
    db: AsyncSession,
    current_user: User,
    character_id: int,
    limit: int = 100,
    repository: LorebookRepository | None = None,
) -> list[LorebookEntryResponse]:
    """校验角色归属后返回角色的 lorebook 条目列表。"""
    await assert_character_owned(db=db, user_id=int(current_user.id), character_id=character_id)
    rows = await (repository or LorebookRepository()).list_entries(
        db,
        character_id=character_id,
        limit=limit,
    )
    return [serialize_lorebook_entry(row) for row in rows]


async def create_lorebook_entry(
    *,
    db: AsyncSession,
    current_user: User,
    character_id: int,
    payload: LorebookEntryCreateRequest,
    repository: LorebookRepository | None = None,
) -> LorebookEntryResponse:
    """校验角色归属后创建 lorebook 条目。"""
    await assert_character_owned(db=db, user_id=int(current_user.id), character_id=character_id)
    repo = repository or LorebookRepository()
    row = await repo.create_entry(
        db,
        character_id=character_id,
        title=payload.title,
        content=payload.content,
        trigger_type=payload.trigger_type,
        keys=payload.keys,
        regex_pattern=payload.regex_pattern,
        priority=payload.priority,
        token_budget=payload.token_budget,
        enabled=payload.enabled,
    )
    await _refresh_if_possible(db, row)
    try:
        await db.commit()
    except Exception:
        await _rollback_if_possible(db)
        raise
    return serialize_lorebook_entry(row)


async def update_lorebook_entry(
    *,
    db: AsyncSession,
    current_user: User,
    entry_id: int,
    payload: LorebookEntryUpdateRequest,
    repository: LorebookRepository | None = None,
) -> LorebookEntryResponse:
    """校验条目归属并更新 lorebook 条目。"""
    repo = repository or LorebookRepository()
    row = await _get_owned_lorebook_entry(
        db=db,
        current_user=current_user,
        entry_id=entry_id,
        repository=repo,
    )
    values = _validated_update_values(row, payload)
    updated = await repo.update_entry(db, entry=row, values=values)
    await _refresh_if_possible(db, updated)
    try:
        await db.commit()
    except Exception:
        await _rollback_if_possible(db)
        raise
    return serialize_lorebook_entry(updated)


async def delete_lorebook_entry(
    *,
    db: AsyncSession,
    current_user: User,
    entry_id: int,
    repository: LorebookRepository | None = None,
) -> LorebookEntryDeleteResponse:
    """校验条目归属并删除 lorebook 条目。"""
    repo = repository or LorebookRepository()
    await _get_owned_lorebook_entry(
        db=db,
        current_user=current_user,
        entry_id=entry_id,
        repository=repo,
    )
    deleted_count = await repo.delete_entry(db, entry_id=entry_id)
    if deleted_count <= 0:
        raise NotFoundError("Lorebook entry not found", code="LOREBOOK_ENTRY_NOT_FOUND")
    try:
        await db.commit()
    except Exception:
        await _rollback_if_possible(db)
        raise
    return LorebookEntryDeleteResponse(result="deleted", entry_id=entry_id)


async def preview_lorebook_entries(
    *,
    db: AsyncSession,
    current_user: User,
    character_id: int,
    text: str,
    matcher: LorebookMatcher | None = None,
) -> LorebookPreviewResponse:
    """用真实匹配器预览一段文本会触发哪些 Lorebook 条目。"""
    await assert_character_owned(db=db, user_id=int(current_user.id), character_id=character_id)
    state = CharacterRuntimeState(
        user_id=int(current_user.id),
        character_id=character_id,
        conversation_id=0,
        current_user_message=text,
        current_message_time=None,
        trace_id=None,
    )
    matched = await (matcher or LorebookMatcher()).match(db, state=state)
    return LorebookPreviewResponse(
        text=text,
        matched_entries=[
            LorebookPreviewEntryResponse(
                entry_id=item.entry_id,
                title=item.title,
                content_preview=_preview_text(item.content),
                trigger_type=item.trigger_type,
                matched_keys=list(item.matched_keys),
                priority=item.priority,
                token_budget=item.token_budget,
            )
            for item in matched
        ],
    )


async def _get_owned_lorebook_entry(
    *,
    db: AsyncSession,
    current_user: User,
    entry_id: int,
    repository: LorebookRepository,
) -> LorebookEntry:
    """读取 lorebook 条目并确认其角色属于当前用户。"""
    row = await repository.get_entry_by_id(db, entry_id=entry_id)
    if row is None:
        raise NotFoundError("Lorebook entry not found", code="LOREBOOK_ENTRY_NOT_FOUND")
    await assert_character_owned(db=db, user_id=int(current_user.id), character_id=int(row.character_id))
    return row


def _validated_update_values(
    row: LorebookEntry,
    payload: LorebookEntryUpdateRequest,
) -> dict[str, object]:
    """合并旧值与局部更新，并复用创建模型做完整校验。"""
    existing = {
        "title": row.title,
        "content": row.content,
        "trigger_type": row.trigger_type,
        "keys": list(row.trigger_keys or []),
        "regex_pattern": row.regex_pattern,
        "priority": row.priority,
        "token_budget": row.token_budget,
        "enabled": row.enabled,
    }
    update_data = payload.model_dump(exclude_unset=True)
    merged = {**existing, **update_data}
    try:
        validated = LorebookEntryCreateRequest(**merged)
    except PydanticValidationError as exc:
        raise ValidationError(
            "Invalid lorebook update",
            code="INVALID_LOREBOOK_ENTRY",
            details=exc.errors(),
        ) from exc
    validated_values = validated.model_dump()
    return {key: validated_values[key] for key in update_data}


def serialize_lorebook_entry(row: LorebookEntry) -> LorebookEntryResponse:
    """将 lorebook ORM 记录序列化为 API 响应模型。"""
    return LorebookEntryResponse(
        id=int(row.id),
        character_id=int(row.character_id),
        title=row.title,
        content=row.content,
        trigger_type=row.trigger_type,
        keys=list(row.trigger_keys or []),
        regex_pattern=row.regex_pattern,
        priority=int(row.priority),
        token_budget=int(row.token_budget),
        enabled=bool(row.enabled),
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def _refresh_if_possible(db: AsyncSession, row: LorebookEntry) -> None:
    """刷新刚写入的 lorebook 记录以获取数据库字段。"""
    await db.refresh(row)


async def _rollback_if_possible(db: AsyncSession) -> None:
    """在 lorebook 写入失败时回滚当前事务。"""
    await db.rollback()


def _preview_text(value: str, *, limit: int = 120) -> str:
    """生成 lorebook 预览文本。"""
    text = value.strip()
    if len(text) <= limit:
        return text
    return f"{text[:limit].rstrip()}..."
