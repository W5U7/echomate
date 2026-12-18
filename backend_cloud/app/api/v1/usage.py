from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.response import success_response
from app.db.database import get_async_db
from app.llm_settings.usage_service import (
    UsageAnalyticsResponse,
    UsageGranularity,
    UsageTimePreset,
    usage_analytics_service,
)
from app.models.auth import User
from app.schemas.common import ApiSuccessResponse


router = APIRouter(prefix="/usage")


@router.get(
    "/analytics",
    response_model=ApiSuccessResponse[UsageAnalyticsResponse],
    summary="查询个人模型用量统计与时间序列趋势",
)
async def get_usage_analytics(
    preset: Annotated[UsageTimePreset | None, Query()] = None,
    start: Annotated[str | None, Query(max_length=32)] = None,
    end: Annotated[str | None, Query(max_length=32)] = None,
    granularity: Annotated[UsageGranularity | None, Query()] = None,
    tz: Annotated[str | None, Query(max_length=64)] = None,
    source: Annotated[str | None, Query(max_length=32)] = None,
    purpose: Annotated[str | None, Query(max_length=64)] = None,
    model: Annotated[str | None, Query(max_length=128)] = None,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    result = await usage_analytics_service.get_analytics(
        db=db,
        user_id=int(current_user.id),
        preset=preset,
        start=start,
        end=end,
        granularity=granularity,
        tz_name=tz,
        source=source,
        purpose=purpose,
        model=model,
    )
    return success_response(result.model_dump(mode="json"))


@router.get(
    "/export",
    summary="导出当前筛选条件的个人模型用量 CSV",
)
async def export_usage_csv(
    preset: Annotated[UsageTimePreset | None, Query()] = None,
    start: Annotated[str | None, Query(max_length=32)] = None,
    end: Annotated[str | None, Query(max_length=32)] = None,
    granularity: Annotated[UsageGranularity | None, Query()] = None,
    tz: Annotated[str | None, Query(max_length=64)] = None,
    source: Annotated[str | None, Query(max_length=32)] = None,
    purpose: Annotated[str | None, Query(max_length=64)] = None,
    model: Annotated[str | None, Query(max_length=128)] = None,
    db: AsyncSession = Depends(get_async_db),
    current_user: User = Depends(get_current_user),
):
    filename, csv_bytes = await usage_analytics_service.export_csv(
        db=db,
        user_id=int(current_user.id),
        preset=preset,
        start=start,
        end=end,
        granularity=granularity,
        tz_name=tz,
        source=source,
        purpose=purpose,
        model=model,
    )
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
            "Cache-Control": "no-store",
        },
    )
