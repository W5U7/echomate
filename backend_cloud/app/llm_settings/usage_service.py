from __future__ import annotations

from datetime import datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.llm_settings.repository import LLMSettingsRepository


_DEFAULT_TIMEZONE = "Asia/Shanghai"


class UsagePeriodTotals(BaseModel):
    total_tokens: int
    request_count: int


class UsageSummaryResponse(BaseModel):
    timezone: str
    today: UsagePeriodTotals
    month: UsagePeriodTotals
    all_time: UsagePeriodTotals


def resolve_timezone(tz_name: str | None) -> tuple[str, ZoneInfo]:
    candidate = (tz_name or "").strip() or _DEFAULT_TIMEZONE
    try:
        return candidate, ZoneInfo(candidate)
    except ZoneInfoNotFoundError:
        return _DEFAULT_TIMEZONE, ZoneInfo(_DEFAULT_TIMEZONE)


class UsageSummaryService:
    def __init__(self, *, repository: LLMSettingsRepository | None = None) -> None:
        self._repository = repository or LLMSettingsRepository()

    async def get_summary(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        tz_name: str | None = None,
        now_utc: datetime | None = None,
    ) -> UsageSummaryResponse:
        resolved_tz_name, tz = resolve_timezone(tz_name)
        current_utc = now_utc or datetime.now(timezone.utc)
        if current_utc.tzinfo is None:
            current_utc = current_utc.replace(tzinfo=timezone.utc)
        local_now = current_utc.astimezone(tz)

        today_start_local = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
        month_start_local = today_start_local.replace(day=1)

        agg = await self._repository.get_usage_summary_aggregates(
            db,
            user_id=user_id,
            today_start_utc=today_start_local.astimezone(timezone.utc),
            month_start_utc=month_start_local.astimezone(timezone.utc),
        )
        return UsageSummaryResponse(
            timezone=resolved_tz_name,
            today=UsagePeriodTotals(
                total_tokens=agg.today_tokens,
                request_count=agg.today_requests,
            ),
            month=UsagePeriodTotals(
                total_tokens=agg.month_tokens,
                request_count=agg.month_requests,
            ),
            all_time=UsagePeriodTotals(
                total_tokens=agg.total_tokens,
                request_count=agg.total_requests,
            ),
        )


usage_summary_service = UsageSummaryService()
