from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.models.auth import User
from app.schemas.character_model import (
    CharacterChatListItemResponse,
    CharacterCreateRequest,
    CharacterDeleteResponse,
    CharacterProfileResponse,
    CharacterResponse,
    CharacterUpdateRequest,
)
from app.schemas.common import ApiSuccessResponse
from app.services.character_service import (
    create_character,
    delete_character,
    get_character_detail,
    list_characters,
    list_chat_characters,
    update_character,
)


router = APIRouter()


@router.get(
    "/characters",
    response_model=ApiSuccessResponse[list[CharacterResponse]],
    summary="获取当前用户的角色列表",
)
async def read_characters(
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    characters = await list_characters(db=db, current_user=current_user)
    payload = [CharacterResponse.model_validate(character).model_dump() for character in characters]
    return success_response(payload)


@router.post(
    "/characters",
    response_model=ApiSuccessResponse[CharacterResponse],
    summary="创建角色和默认配置",
)
async def create_character_route(
    payload: CharacterCreateRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    result = await create_character(db=db, current_user=current_user, payload=payload)
    return success_response(CharacterResponse.model_validate(result.character).model_dump())


@router.get(
    "/characters/chat-list",
    response_model=ApiSuccessResponse[list[CharacterChatListItemResponse]],
    summary="获取聊天列表",
)
async def read_character_chat_list(
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    rows = await list_chat_characters(db=db, current_user=current_user)
    payload = [
        CharacterChatListItemResponse(
            id=character.id,
            user_id=character.user_id,
            name=character.name,
            avatar_url=character.avatar_url,
            short_description=character.short_description,
            created_at=character.created_at,
            updated_at=character.updated_at,
            conversation_id=conversation.id if conversation else None,
            last_message_content=conversation.last_message_content if conversation else None,
            last_message_at=conversation.last_message_at if conversation else None,
            profile=CharacterProfileResponse.model_validate(character.profile) if character.profile else None,
        ).model_dump()
        for character, conversation in rows
    ]
    return success_response(payload)


@router.get(
    "/characters/{character_id}",
    response_model=ApiSuccessResponse[CharacterResponse],
    summary="获取角色详情",
)
async def read_character_detail(
    character_id: int,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    result = await get_character_detail(
        db=db,
        current_user=current_user,
        character_id=character_id,
    )
    return success_response(CharacterResponse.model_validate(result.character).model_dump())


@router.delete(
    "/characters/{character_id}",
    response_model=ApiSuccessResponse[CharacterDeleteResponse],
    summary="删除角色和关联数据",
)
async def delete_character_route(
    character_id: int,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    result = await delete_character(
        db=db,
        current_user=current_user,
        character_id=character_id,
    )
    payload = CharacterDeleteResponse(
        result="deleted",
        character_id=result.character_id,
    )
    return success_response(payload.model_dump())


@router.patch(
    "/characters/{character_id}",
    response_model=ApiSuccessResponse[CharacterResponse],
    summary="更新角色和配置",
)
async def update_character_route(
    character_id: int,
    payload: CharacterUpdateRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    result = await update_character(
        db=db,
        current_user=current_user,
        character_id=character_id,
        payload=payload,
    )
    return success_response(CharacterResponse.model_validate(result.character).model_dump())
