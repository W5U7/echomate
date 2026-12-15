from __future__ import annotations

import logging

from fastapi import UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.crud.character import get_owned_character
from app.models.auth import User
from app.models.character import Character
from app.services.avatar_storage import delete_local_avatar, is_local_avatar_url, save_avatar_upload


logger = logging.getLogger(__name__)


async def set_current_user_avatar(
    *,
    db: AsyncSession,
    user: User,
    file: UploadFile,
) -> User:
    old_avatar_url = user.avatar_url
    stored = await save_avatar_upload(file=file, owner_type="users", owner_id=user.id)
    user.avatar_url = stored.avatar_url

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        _cleanup_local_avatar_file(stored.avatar_url)
        raise

    await db.refresh(user)
    _cleanup_local_avatar_file(old_avatar_url)
    return user


async def clear_current_user_avatar(
    *,
    db: AsyncSession,
    user: User,
) -> User:
    old_avatar_url = user.avatar_url
    if old_avatar_url is None:
        return user

    user.avatar_url = None
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    await db.refresh(user)
    _cleanup_local_avatar_file(old_avatar_url)
    return user


async def set_character_avatar(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
    file: UploadFile,
) -> Character:
    character = await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    old_avatar_url = character.avatar_url
    stored = await save_avatar_upload(file=file, owner_type="characters", owner_id=character.id)
    character.avatar_url = stored.avatar_url

    try:
        await db.commit()
    except Exception:
        await db.rollback()
        _cleanup_local_avatar_file(stored.avatar_url)
        raise

    character = await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    _cleanup_local_avatar_file(old_avatar_url)
    return character


async def clear_character_avatar(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
) -> Character:
    character = await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    old_avatar_url = character.avatar_url
    if old_avatar_url is None:
        return character

    character.avatar_url = None
    try:
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    character = await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    _cleanup_local_avatar_file(old_avatar_url)
    return character


def _cleanup_local_avatar_file(avatar_url: str | None) -> None:
    if not is_local_avatar_url(avatar_url):
        return
    if not delete_local_avatar(avatar_url):
        logger.warning("Local avatar cleanup failed: %s", avatar_url)
