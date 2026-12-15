from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from app.crud.character import (
    create_character_entity,
    delete_character_entity,
    get_owned_character,
    get_owned_character_delete_target,
    list_characters_with_latest_conversation,
    list_characters_by_user,
    update_character_fields,
    upsert_profile,
)
from app.models.auth import User
from app.models.character import Character
from app.models.chat import Conversation
from app.schemas.character_model import CharacterCreateRequest, CharacterUpdateRequest
from app.services.avatar_storage import delete_local_avatar


@dataclass(slots=True)
class CharacterDetailResult:
    character: Character


@dataclass(slots=True)
class DeleteCharacterResult:
    character_id: int


async def list_characters(db: AsyncSession, *, current_user: User) -> list[Character]:
    """列出当前用户创建的全部角色。"""
    return await list_characters_by_user(db=db, user_id=current_user.id)


async def list_chat_characters(
    db: AsyncSession,
    *,
    current_user: User,
) -> list[tuple[Character, Conversation | None]]:
    """列出当前用户的聊天角色及各自最近会话。"""
    return await list_characters_with_latest_conversation(db=db, user_id=current_user.id)


async def create_character(
    db: AsyncSession,
    *,
    current_user: User,
    payload: CharacterCreateRequest,
) -> CharacterDetailResult:
    """创建角色并返回带默认资料的角色详情。"""
    character = await create_character_entity(
        db=db,
        user_id=current_user.id,
        payload=payload,
    )
    await db.commit()
    character = await get_owned_character(db=db, user_id=current_user.id, character_id=character.id)
    return CharacterDetailResult(character=character)


async def get_character_detail(
    db: AsyncSession,
    *,
    current_user: User,
    character_id: int,
) -> CharacterDetailResult:
    """读取当前用户拥有的角色详情。"""
    character = await get_owned_character(db=db, user_id=current_user.id, character_id=character_id)
    return CharacterDetailResult(character=character)


async def update_character(
    db: AsyncSession,
    *,
    current_user: User,
    character_id: int,
    payload: CharacterUpdateRequest,
) -> CharacterDetailResult:
    """更新当前用户拥有的角色基础信息和资料配置。"""
    character = await get_owned_character(db=db, user_id=current_user.id, character_id=character_id)
    update_character_fields(character=character, payload=payload)

    if payload.profile is not None:
        await upsert_profile(db=db, character_id=character.id, payload=payload.profile)

    await db.commit()
    character = await get_owned_character(db=db, user_id=current_user.id, character_id=character_id)
    return CharacterDetailResult(character=character)


async def delete_character(
    db: AsyncSession,
    *,
    current_user: User,
    character_id: int,
) -> DeleteCharacterResult:
    """删除当前用户拥有的角色，并清理本地头像文件。"""
    delete_target = await get_owned_character_delete_target(
        db=db,
        user_id=current_user.id,
        character_id=character_id,
    )
    await delete_character_entity(
        db=db,
        user_id=current_user.id,
        character_id=character_id,
    )
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    delete_local_avatar(delete_target.avatar_url)
    return DeleteCharacterResult(character_id=delete_target.character_id)
