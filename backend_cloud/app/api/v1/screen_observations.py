from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.models.auth import User
from app.schemas.common import ApiSuccessResponse
from app.schemas.screen_observation_model import ScreenObservationPrivacyCleanupResponse
from app.services import screen_observation_privacy_service


router = APIRouter()


@router.delete(
    "/aichat/conversations/by-character/{character_id}/screen-observations/images",
    response_model=ApiSuccessResponse[ScreenObservationPrivacyCleanupResponse],
    summary="清理角色保留的屏幕观察原图",
)
async def delete_character_screen_observation_images(
    character_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    """正式用户接口：补扫并删除角色全部可安全删除的原图。"""
    result = await screen_observation_privacy_service.delete_character_screen_observation_images(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
    )
    return success_response(result.model_dump(mode="json"))
