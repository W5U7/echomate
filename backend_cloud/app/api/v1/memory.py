from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.models.auth import User
from app.schemas.common import ApiSuccessResponse
from app.schemas.memory_model import (
    CharacterMemoryCreateRequest,
    CharacterMemoryDeleteResponse,
    CharacterMemoryResponse,
    CharacterMemorySnapshotResponse,
    CharacterMemoryUpdateRequest,
    MemoryCategoryLiteral,
)
from app.services import memory_service


router = APIRouter(prefix="/memory")


@router.get(
    "/characters/{character_id}",
    response_model=ApiSuccessResponse[CharacterMemorySnapshotResponse],
    summary="查询角色长期记忆列表与会话摘要",
)
async def get_character_memory_snapshot(
    character_id: int,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    category: Annotated[MemoryCategoryLiteral | None, Query()] = None,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """返回当前用户指定角色的长期记忆列表（置顶优先）与独立会话滚动摘要。"""
    result = await memory_service.get_character_memory_snapshot(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
        limit=limit,
        category=category,
    )
    return success_response(result.model_dump(mode="json"))


@router.post(
    "/characters/{character_id}",
    response_model=ApiSuccessResponse[CharacterMemoryResponse],
    summary="手动新增角色长期记忆",
)
async def create_character_memory(
    character_id: int,
    payload: CharacterMemoryCreateRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """为当前用户指定角色新增一条长期记忆。"""
    result = await memory_service.create_character_memory(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
        category=payload.category,
        content=payload.content,
        pinned=payload.pinned,
    )
    return success_response(result.model_dump(mode="json"))


@router.patch(
    "/{memory_id}",
    response_model=ApiSuccessResponse[CharacterMemoryResponse],
    summary="编辑或置顶单条长期记忆",
)
async def update_character_memory(
    memory_id: int,
    payload: CharacterMemoryUpdateRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """编辑当前用户拥有的单条记忆内容、分类或置顶状态。"""
    result = await memory_service.update_character_memory(
        db=db,
        user_id=int(current_user.id),
        memory_id=memory_id,
        updates=payload.model_dump(exclude_unset=True),
    )
    return success_response(result.model_dump(mode="json"))


@router.delete(
    "/{memory_id}",
    response_model=ApiSuccessResponse[CharacterMemoryDeleteResponse],
    summary="删除单条长期记忆",
)
async def delete_character_memory(
    memory_id: int,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """永久删除当前用户拥有的单条长期记忆。"""
    result = await memory_service.delete_character_memory(
        db=db,
        user_id=int(current_user.id),
        memory_id=memory_id,
    )
    return success_response(result.model_dump(mode="json"))
