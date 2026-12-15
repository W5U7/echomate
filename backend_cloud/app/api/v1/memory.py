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
    CharacterMemorySnapshotResponse,
    MemoryStatusUpdateRequest,
    MemoryStatusUpdateResponse,
    RelationshipEventDeleteResponse,
    RelationshipEventEditRequest,
    RelationshipEventResponse,
)
from app.services import memory_service


router = APIRouter(prefix="/memory")


@router.get(
    "/characters/{character_id}",
    response_model=ApiSuccessResponse[CharacterMemorySnapshotResponse],
    summary="查询角色记忆",
)
async def get_character_memory_snapshot(
    character_id: int,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """返回当前用户指定角色的长期记忆和会话摘要快照。"""
    result = await memory_service.get_character_memory_snapshot(
        db=db,
        user_id=int(current_user.id),
        character_id=character_id,
        limit=limit,
    )
    return success_response(result.model_dump(mode="json"))


@router.post(
    "/{memory_type}/{memory_id}/status",
    response_model=ApiSuccessResponse[MemoryStatusUpdateResponse],
    summary="更新记忆状态",
)
async def update_memory_status(
    memory_type: str,
    memory_id: int,
    payload: MemoryStatusUpdateRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """更新当前用户拥有的单条记忆记录状态。"""
    result = await memory_service.update_memory_status(
        db=db,
        user_id=int(current_user.id),
        memory_type=memory_type,
        memory_id=memory_id,
        status=payload.status,
    )
    return success_response(result.model_dump(mode="json"))


@router.patch(
    "/relationship_events/{event_id}",
    response_model=ApiSuccessResponse[RelationshipEventResponse],
    summary="编辑关系事件标题与内容",
)
async def edit_relationship_event(
    event_id: int,
    payload: RelationshipEventEditRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """编辑当前用户拥有的关系事件可编辑字段。"""
    result = await memory_service.update_relationship_event(
        db=db,
        user_id=int(current_user.id),
        event_id=event_id,
        updates=payload.model_dump(exclude_unset=True),
    )
    return success_response(result.model_dump(mode="json"))


@router.delete(
    "/relationship_events/{event_id}",
    response_model=ApiSuccessResponse[RelationshipEventDeleteResponse],
    summary="永久删除关系事件",
)
async def delete_relationship_event(
    event_id: int,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """永久删除当前用户拥有的关系事件。"""
    result = await memory_service.delete_relationship_event(
        db=db,
        user_id=int(current_user.id),
        event_id=event_id,
    )
    return success_response(result.model_dump(mode="json"))
