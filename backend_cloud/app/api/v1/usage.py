from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.llm_settings.usage_service import (
    UsageSummaryResponse,
    usage_summary_service,
)
from app.models.auth import User
from app.schemas.common import ApiSuccessResponse


router = APIRouter(prefix="/usage")


@router.get(
    "/summary",
    response_model=ApiSuccessResponse[UsageSummaryResponse],
    summary="查询今日、本月与累计个人模型用量汇总",
)
async def get_usage_summary(
    tz: Annotated[str | None, Query(max_length=64)] = None,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    result = await usage_summary_service.get_summary(
        db=db,
        user_id=int(current_user.id),
        tz_name=tz,
    )
    return success_response(result.model_dump(mode="json"))
