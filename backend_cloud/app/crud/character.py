from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import and_, case, delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.character_config.public import (
    default_reply_strategy_for_persist,
    normalize_reply_strategy_for_persist,
)
from app.core.errors import NotFoundError
from app.models.character import Character, CharacterProfile
from app.models.chat import Conversation
from app.models.enums import ConversationChannel
from app.schemas.character_model import (
    CharacterCreateRequest,
    CharacterProfileUpsertRequest,
    CharacterUpdateRequest,
    JSONObject,
)


@dataclass(slots=True)
class CharacterDeleteTarget:
    character_id: int
    avatar_url: str | None


async def list_characters_by_user(db: AsyncSession, user_id: int) -> list[Character]:
    """查询当前用户拥有的全部角色，并预加载角色资料。"""
    stmt = (
        select(Character)
        .options(selectinload(Character.profile))
        .where(Character.user_id == user_id)
        .order_by(Character.updated_at.desc(), Character.id.desc())
    )
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def list_characters_with_latest_conversation(
    db: AsyncSession,
    *,
    user_id: int,
    channel: str | ConversationChannel = ConversationChannel.CHAT.value,
) -> list[tuple[Character, Conversation | None]]:
    """查询角色列表并附带指定频道的最近会话，用于会话列表排序。"""
    normalized_channel = str(channel or ConversationChannel.CHAT.value)
    stmt = (
        select(Character, Conversation)
        .options(selectinload(Character.profile))
        .outerjoin(
            Conversation,
            and_(
                Conversation.character_id == Character.id,
                Conversation.user_id == user_id,
                Conversation.channel == normalized_channel,
            ),
        )
        .where(Character.user_id == user_id)
        .order_by(
            case((Conversation.last_message_at.is_(None), 1), else_=0),
            Conversation.last_message_at.desc(),
            Character.updated_at.desc(),
            Character.id.desc(),
        )
    )
    rows = (await db.execute(stmt)).all()
    return [(row[0], row[1]) for row in rows]


async def create_character_entity(
    db: AsyncSession,
    *,
    user_id: int,
    payload: CharacterCreateRequest,
) -> Character:
    """创建角色实体和默认角色资料配置。"""
    character = Character(
        user_id=user_id,
        name=payload.name,
        short_description=payload.short_description,
    )
    db.add(character)
    await db.flush()

    profile_payload = payload.profile
    profile = CharacterProfile(
        character_id=character.id,
        personality_traits=profile_payload.personality_traits if profile_payload else None,
        speaking_style=profile_payload.speaking_style if profile_payload else None,
        system_prompt=profile_payload.system_prompt if profile_payload else None,
        reply_strategy=_reply_strategy_for_persist(profile_payload),
    )
    db.add(profile)
    await db.flush()
    return character


async def assert_character_owned(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    for_update: bool = False,
) -> int:
    """轻量校验角色归属（仅查主键，不触发 selectinload(profile)），不存在时抛出 404。"""
    stmt = select(Character.id).where(Character.id == character_id, Character.user_id == user_id)
    if for_update:
        stmt = stmt.with_for_update()
    owned_id = (await db.execute(stmt)).scalar_one_or_none()
    if owned_id is None:
        raise NotFoundError("角色不存在", code="CHARACTER_NOT_FOUND")
    return int(owned_id)


async def get_owned_character(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
    for_update: bool = False,
    include_profile: bool = True,
) -> Character:
    """按用户归属读取角色，不存在或不属于当前用户时抛出 404。"""
    stmt = select(Character).where(Character.id == character_id, Character.user_id == user_id)
    if include_profile:
        stmt = stmt.options(selectinload(Character.profile))
    if for_update:
        stmt = stmt.with_for_update()
    result = await db.execute(stmt)
    character = result.scalars().first()
    if character is None:
        raise NotFoundError("角色不存在", code="CHARACTER_NOT_FOUND")
    return character


async def get_owned_character_delete_target(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
) -> CharacterDeleteTarget:
    """读取删除角色前需要的最小信息，包括头像 URL。"""
    stmt = select(Character.id, Character.avatar_url).where(
        Character.id == character_id,
        Character.user_id == user_id,
    )
    row = (await db.execute(stmt)).first()
    if row is None:
        raise NotFoundError("角色不存在", code="CHARACTER_NOT_FOUND")
    return CharacterDeleteTarget(character_id=row[0], avatar_url=row[1])


async def delete_character_entity(
    db: AsyncSession,
    *,
    user_id: int,
    character_id: int,
) -> None:
    """删除当前用户拥有的指定角色。"""
    stmt = delete(Character).where(Character.id == character_id, Character.user_id == user_id)
    result = await db.execute(stmt)
    deleted_count = int(result.rowcount or 0)
    if deleted_count <= 0:
        raise NotFoundError("角色不存在", code="CHARACTER_NOT_FOUND")


async def get_profile_by_character_id(
    db: AsyncSession,
    *,
    character_id: int,
    for_update: bool = False,
) -> CharacterProfile | None:
    """按角色 ID 读取角色资料，可选加行级 FOR UPDATE 锁避免策略状态并发覆写。"""
    stmt = select(CharacterProfile).where(CharacterProfile.character_id == character_id)
    if for_update:
        stmt = stmt.with_for_update()
    result = await db.execute(stmt)
    return result.scalars().first()


async def upsert_profile(
    db: AsyncSession,
    *,
    character_id: int,
    payload: CharacterProfileUpsertRequest,
) -> CharacterProfile:
    """创建或更新角色资料，并规范化可持久化配置。"""
    existing = await get_profile_by_character_id(db=db, character_id=character_id)

    if existing is None:
        profile = CharacterProfile(
            character_id=character_id,
            personality_traits=payload.personality_traits,
            speaking_style=payload.speaking_style,
            system_prompt=payload.system_prompt,
            reply_strategy=_reply_strategy_for_persist(payload),
        )
        db.add(profile)
        await db.flush()
        return profile

    _apply_profile_update(existing, payload)

    await db.flush()
    return existing


def update_character_fields(character: Character, payload: CharacterUpdateRequest) -> None:
    """把角色基础信息更新请求应用到已有角色实体。"""
    fields = payload.model_fields_set
    if "name" in fields and payload.name is not None:
        character.name = payload.name
    if "short_description" in fields:
        character.short_description = payload.short_description


def _apply_profile_update(profile: CharacterProfile, payload: CharacterProfileUpsertRequest) -> None:
    """把资料更新请求应用到已有角色资料实体。"""
    fields = payload.model_fields_set
    if "personality_traits" in fields:
        profile.personality_traits = payload.personality_traits
    if "speaking_style" in fields:
        profile.speaking_style = payload.speaking_style
    if "system_prompt" in fields:
        profile.system_prompt = payload.system_prompt
    if "reply_strategy" in fields:
        profile.reply_strategy = _reply_strategy_for_persist(
            payload,
            existing_reply_strategy=profile.reply_strategy,
        )


def _reply_strategy_for_persist(
    payload: CharacterProfileUpsertRequest | None,
    *,
    existing_reply_strategy: object = None,
) -> JSONObject:
    """解析回复策略配置，缺失时使用默认持久化配置，并在省略 quiet_hours 时保留原值。"""
    if payload is None or payload.reply_strategy is None:
        return default_reply_strategy_for_persist()
    persisted = normalize_reply_strategy_for_persist(payload.reply_strategy)
    if (
        "quiet_hours" not in payload.reply_strategy.live2d.model_fields_set
        and isinstance(existing_reply_strategy, dict)
    ):
        existing_live2d = existing_reply_strategy.get("live2d")
        existing_quiet_hours = (
            existing_live2d.get("quiet_hours") if isinstance(existing_live2d, dict) else None
        )
        persisted_live2d = persisted.get("live2d")
        if isinstance(existing_quiet_hours, dict) and isinstance(persisted_live2d, dict):
            persisted_live2d["quiet_hours"] = dict(existing_quiet_hours)
    return persisted
