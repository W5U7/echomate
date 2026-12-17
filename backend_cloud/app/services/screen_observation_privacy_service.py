"""屏幕观察原图隐私清理服务（服务正式用户删除接口与调试面板）。"""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.conversation.public import commit_or_rollback
from app.core.errors import ConflictError, NotFoundError
from app.crud.character import get_owned_character
from app.schemas.screen_observation_model import ScreenObservationPrivacyCleanupResponse
from app.screen_observation.public import (
    cancel_screen_observation_analysis,
    delete_screen_observation_image,
    get_screen_observation_analysis,
    list_screen_observation_analyses,
    prepare_screen_observation_image_deletion,
    run_screen_observation_image_task,
)


async def delete_screen_observation_image_for_user(
    *,
    db: AsyncSession,
    user_id: int,
    observation_id: str,
) -> tuple[str, bool]:
    """删除单张归属用户原图并抹去 file_url 与 source_name。"""
    record = await get_screen_observation_analysis(
        db,
        user_id=user_id,
        observation_id=observation_id,
    )
    if record is None:
        await db.rollback()
        raise NotFoundError(
            "Screen observation debug record not found",
            code="SCREEN_OBSERVATION_DEBUG_NOT_FOUND",
        )
    try:
        await get_owned_character(
            db=db,
            user_id=user_id,
            character_id=record.character_id,
            for_update=True,
        )
        locked = await prepare_screen_observation_image_deletion(
            db,
            user_id=user_id,
            character_id=record.character_id,
            observation_id=observation_id,
        )
        deleted = await run_screen_observation_image_task(
            delete_screen_observation_image,
            user_id=user_id,
            character_id=locked.character_id,
            observation_id=locked.observation_id,
        )
        locked.file_url = ""
        locked.source_name = None
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return locked.observation_id, deleted


async def delete_character_screen_observation_images(
    *,
    db: AsyncSession,
    user_id: int,
    character_id: int,
) -> ScreenObservationPrivacyCleanupResponse:
    """补扫并删除角色全部可安全删除的保留原图。"""
    await get_owned_character(db=db, user_id=user_id, character_id=character_id)
    await db.rollback()

    deleted_images = 0
    before_id: int | None = None
    while True:
        records = await list_screen_observation_analyses(
            db,
            user_id=user_id,
            character_id=character_id,
            limit=100,
            before_id=before_id,
        )
        if not records:
            await db.rollback()
            break
        before_id = records[-1].id
        for record in records:
            status = record.status
            if status == "uploaded":
                try:
                    await get_owned_character(
                        db=db,
                        user_id=user_id,
                        character_id=character_id,
                        for_update=True,
                    )
                    await cancel_screen_observation_analysis(
                        db,
                        user_id=user_id,
                        character_id=character_id,
                        observation_id=record.observation_id,
                    )
                    await commit_or_rollback(db)
                except ConflictError:
                    await db.rollback()
                    continue
                status = "superseded"
            if status not in {"success", "failed", "superseded"}:
                continue
            try:
                _, deleted = await delete_screen_observation_image_for_user(
                    db=db,
                    user_id=user_id,
                    observation_id=record.observation_id,
                )
            except ConflictError:
                continue
            if deleted:
                deleted_images += 1
        if len(records) < 100:
            await db.rollback()
            break

    return ScreenObservationPrivacyCleanupResponse(
        character_id=character_id,
        deleted_images=deleted_images,
    )


__all__ = [
    "delete_character_screen_observation_images",
    "delete_screen_observation_image_for_user",
]
