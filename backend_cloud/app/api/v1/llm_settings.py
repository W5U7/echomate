from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.llm_settings.service import (
    LlmRoutingUpdateRequest,
    LlmSettingsOverview,
    LlmSlotConfigView,
    LlmSlotDeleteResponse,
    LlmSlotTestRequest,
    LlmSlotTestResponse,
    LlmSlotUpsertRequest,
    llm_settings_service,
)
from app.models.auth import User
from app.schemas.common import ApiSuccessResponse


router = APIRouter(prefix="/settings/llm")


@router.get(
    "",
    response_model=ApiSuccessResponse[LlmSettingsOverview],
    summary="获取当前用户的自定义 LLM 密钥与路由设置",
)
async def get_llm_settings(
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    result = await llm_settings_service.get_overview(
        db=db,
        user_id=int(current_user.id),
    )
    return success_response(result.model_dump(mode="json"))


@router.put(
    "/routing",
    response_model=ApiSuccessResponse[LlmSettingsOverview],
    summary="更新自定义密钥回退策略",
)
async def update_llm_routing(
    payload: LlmRoutingUpdateRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    result = await llm_settings_service.update_routing(
        db=db,
        user_id=int(current_user.id),
        fallback_to_platform_enabled=payload.fallback_to_platform_enabled,
    )
    return success_response(result.model_dump(mode="json"), message="路由策略已更新")


@router.put(
    "/slots/{slot}",
    response_model=ApiSuccessResponse[LlmSlotConfigView],
    summary="保存或原子替换指定模型槽位的自定义 API Key 配置",
)
async def upsert_llm_slot(
    slot: str,
    payload: LlmSlotUpsertRequest,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    result = await llm_settings_service.upsert_slot(
        db=db,
        user_id=int(current_user.id),
        slot=slot,
        payload=payload,
    )
    return success_response(result.model_dump(mode="json"), message="模型槽位配置已保存")


@router.post(
    "/slots/{slot}/test",
    response_model=ApiSuccessResponse[LlmSlotTestResponse],
    summary="测试草稿或已保存槽位的模型连通性",
)
async def test_llm_slot(
    slot: str,
    payload: LlmSlotTestRequest | None = Body(default=None),
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    result = await llm_settings_service.test_slot(
        db=db,
        user_id=int(current_user.id),
        slot=slot,
        payload=payload,
    )
    return success_response(result.model_dump(mode="json"), message=result.message)


@router.delete(
    "/slots/{slot}",
    response_model=ApiSuccessResponse[LlmSlotDeleteResponse],
    summary="清除指定模型槽位的自定义 API Key 配置",
)
async def delete_llm_slot(
    slot: str,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    result = await llm_settings_service.delete_slot(
        db=db,
        user_id=int(current_user.id),
        slot=slot,
    )
    return success_response(result.model_dump(mode="json"), message="自定义配置已清除")
