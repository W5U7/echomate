from __future__ import annotations

from fastapi import APIRouter, Depends, File, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.models.auth import User
from app.schemas.character_model import CharacterResponse
from app.schemas.login_model import UserMeResponse
from app.schemas.common import ApiSuccessResponse
from app.services.avatar_service import (
    clear_character_avatar,
    clear_current_user_avatar,
    set_character_avatar,
    set_current_user_avatar,
)


router = APIRouter()


@router.post(
    "/me/avatar",
    response_model=ApiSuccessResponse[UserMeResponse],
    summary="上传当前用户头像",
)
async def upload_current_user_avatar(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    current_user = await set_current_user_avatar(db=db, user=current_user, file=file)
    return success_response(UserMeResponse.model_validate(current_user).model_dump())


@router.delete(
    "/me/avatar",
    response_model=ApiSuccessResponse[UserMeResponse],
    summary="移除当前用户头像",
)
async def delete_current_user_avatar(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    current_user = await clear_current_user_avatar(db=db, user=current_user)
    return success_response(UserMeResponse.model_validate(current_user).model_dump())


@router.post(
    "/characters/{character_id}/avatar",
    response_model=ApiSuccessResponse[CharacterResponse],
    summary="上传角色头像",
)
async def upload_character_avatar(
    character_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    character = await set_character_avatar(
        db=db,
        user_id=current_user.id,
        character_id=character_id,
        file=file,
    )
    return success_response(CharacterResponse.model_validate(character).model_dump())


@router.delete(
    "/characters/{character_id}/avatar",
    response_model=ApiSuccessResponse[CharacterResponse],
    summary="移除角色头像",
)
async def delete_character_avatar(
    character_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    character = await clear_character_avatar(
        db=db,
        user_id=current_user.id,
        character_id=character_id,
    )
    return success_response(CharacterResponse.model_validate(character).model_dump())
