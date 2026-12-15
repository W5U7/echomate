from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.models.auth import User
from app.schemas.lorebook_model import (
    LorebookEntryCreateRequest,
    LorebookEntryDeleteResponse,
    LorebookEntryResponse,
    LorebookEntryUpdateRequest,
    LorebookPreviewRequest,
    LorebookPreviewResponse,
)
from app.schemas.common import ApiSuccessResponse
from app.services.lorebook_service import (
    create_lorebook_entry,
    delete_lorebook_entry,
    list_lorebook_entries,
    preview_lorebook_entries,
    update_lorebook_entry,
)


router = APIRouter()


@router.get(
    "/characters/{character_id}/lorebook",
    response_model=ApiSuccessResponse[list[LorebookEntryResponse]],
    summary="查询角色 Lorebook 条目",
)
async def read_character_lorebook_entries(
    character_id: int,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """返回当前用户指定角色的 lorebook 条目。"""
    payload = await list_lorebook_entries(
        db=db,
        current_user=current_user,
        character_id=character_id,
        limit=limit,
    )
    return success_response([item.model_dump() for item in payload])


@router.post(
    "/characters/{character_id}/lorebook",
    response_model=ApiSuccessResponse[LorebookEntryResponse],
    summary="创建角色 Lorebook 条目",
)
async def create_character_lorebook_entry(
    character_id: int,
    payload: LorebookEntryCreateRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """为当前用户指定角色创建 lorebook 条目。"""
    result = await create_lorebook_entry(
        db=db,
        current_user=current_user,
        character_id=character_id,
        payload=payload,
    )
    return success_response(result.model_dump())


@router.post(
    "/characters/{character_id}/lorebook/preview",
    response_model=ApiSuccessResponse[LorebookPreviewResponse],
    summary="预览 Lorebook 触发结果",
)
async def preview_character_lorebook_entries(
    character_id: int,
    payload: LorebookPreviewRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """预览文本会触发当前角色的哪些 lorebook 条目。"""
    result = await preview_lorebook_entries(
        db=db,
        current_user=current_user,
        character_id=character_id,
        text=payload.text,
    )
    return success_response(result.model_dump())


@router.patch(
    "/lorebook/{entry_id}",
    response_model=ApiSuccessResponse[LorebookEntryResponse],
    summary="更新 Lorebook 条目",
)
async def update_lorebook_entry_route(
    entry_id: int,
    payload: LorebookEntryUpdateRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """更新当前用户拥有的 lorebook 条目。"""
    result = await update_lorebook_entry(
        db=db,
        current_user=current_user,
        entry_id=entry_id,
        payload=payload,
    )
    return success_response(result.model_dump())


@router.delete(
    "/lorebook/{entry_id}",
    response_model=ApiSuccessResponse[LorebookEntryDeleteResponse],
    summary="删除 Lorebook 条目",
)
async def delete_lorebook_entry_route(
    entry_id: int,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    """删除当前用户拥有的 lorebook 条目。"""
    result = await delete_lorebook_entry(
        db=db,
        current_user=current_user,
        entry_id=entry_id,
    )
    return success_response(result.model_dump())
