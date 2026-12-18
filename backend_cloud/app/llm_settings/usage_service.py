from __future__ import annotations

import csv
import io
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ValidationError
from app.llm_settings.presets import (
    VALID_PURPOSES,
    UsageCredentialSource,
    UsagePurpose,
)
from app.llm_settings.repository import LLMSettingsRepository


UsageTimePreset = Literal["today", "7d", "30d", "custom"]
UsageGranularity = Literal["1h", "1d", "1w"]

_MAX_CUSTOM_RANGE_DAYS = 90
_FORMULA_TRIGGER_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


class UsageBucketPoint(BaseModel):
    bucket_start: str
    bucket_label: str
    is_in_progress: bool
    input_tokens: int
    output_tokens: int
    reasoning_tokens: int
    cache_hit_tokens: int
    total_tokens: int
    request_count: int
    estimated_cost_usd: float
    platform_tokens: int
    byok_tokens: int
    unreported_usage_requests: int


class UsageQuotaSummary(BaseModel):
    has_platform_quota: bool
    period_label: str | None
    used_tokens: int
    limit_tokens: int | None
    usage_ratio: float | None


class UsageKpis(BaseModel):
    total_tokens: int
    input_tokens: int
    output_tokens: int
    reasoning_tokens: int
    cache_hit_tokens: int
    total_requests: int
    estimated_cost_usd: float
    byok_token_ratio: float
    cache_hit_ratio: float
    unreported_usage_requests: int
    has_any_history: bool


class PurposeBreakdownItem(BaseModel):
    purpose: UsagePurpose
    tokens: int
    requests: int


class SourceBreakdownItem(BaseModel):
    source: UsageCredentialSource
    tokens: int
    requests: int


class UsageAnalyticsResponse(BaseModel):
    timezone: str
    granularity: UsageGranularity
    range_start: str
    range_end: str
    kpis: UsageKpis
    quota: UsageQuotaSummary
    series: list[UsageBucketPoint]
    breakdown_by_purpose: list[PurposeBreakdownItem]
    breakdown_by_source: list[SourceBreakdownItem]
    available_models: list[str]


@dataclass(slots=True)
class _MutableBucket:
    start_local: datetime
    end_local: datetime
    label: str
    is_in_progress: bool
    input_tokens: int = 0
    output_tokens: int = 0
    reasoning_tokens: int = 0
    cache_hit_tokens: int = 0
    total_tokens: int = 0
    request_count: int = 0
    estimated_cost_usd: Decimal = Decimal("0")
    platform_tokens: int = 0
    byok_tokens: int = 0
    unreported_usage_requests: int = 0


def resolve_timezone(tz_name: str | None) -> tuple[str, ZoneInfo]:
    candidate = (tz_name or "").strip()
    if candidate:
        try:
            return candidate, ZoneInfo(candidate)
        except (ZoneInfoNotFoundError, ValueError):
            pass
    return "UTC", ZoneInfo("UTC")


def _parse_iso_date(raw: str | None, *, field_name: str) -> date:
    if not raw or not raw.strip():
        raise ValidationError(f"缺少日期参数 {field_name}", code="INVALID_DATE_RANGE")
    cleaned = raw.strip()
    if len(cleaned) == 10:
        try:
            return date.fromisoformat(cleaned)
        except ValueError as exc:
            raise ValidationError(
                f"日期参数 {field_name} 格式无效，请使用 YYYY-MM-DD",
                code="INVALID_DATE_RANGE",
            ) from exc
    try:
        normalized_dt = cleaned[:-1] + "+00:00" if cleaned.endswith("Z") else cleaned
        return datetime.fromisoformat(normalized_dt).date()
    except ValueError as exc:
        raise ValidationError(
            f"日期参数 {field_name} 格式无效，请使用 YYYY-MM-DD",
            code="INVALID_DATE_RANGE",
        ) from exc


def resolve_date_range_and_granularity(
    *,
    now_local: datetime,
    preset: UsageTimePreset | None,
    start: str | None,
    end: str | None,
    granularity: UsageGranularity | None,
) -> tuple[date, date, UsageGranularity]:
    today = now_local.date()
    effective_preset: UsageTimePreset = preset or ("custom" if (start or end) else "7d")

    if effective_preset == "today":
        start_date = today
        end_date = today
    elif effective_preset == "7d":
        end_date = today
        start_date = today - timedelta(days=6)
    elif effective_preset == "30d":
        end_date = today
        start_date = today - timedelta(days=29)
    else:
        start_date = _parse_iso_date(start, field_name="start")
        end_date = _parse_iso_date(end, field_name="end")
        if start_date > end_date:
            raise ValidationError("开始日期不能晚于结束日期", code="INVALID_DATE_RANGE")
        if (end_date - start_date).days + 1 > _MAX_CUSTOM_RANGE_DAYS:
            raise ValidationError(
                f"自定义查询区间最多支持 {_MAX_CUSTOM_RANGE_DAYS} 天",
                code="DATE_RANGE_TOO_WIDE",
            )

    span_days = (end_date - start_date).days + 1
    if granularity is None:
        effective_granularity: UsageGranularity = "1h" if span_days == 1 else "1d"
    else:
        effective_granularity = granularity

    # Auto-constrain granularity to avoid dense point collapse or meaningless 1-day week rollup.
    if effective_granularity == "1h" and span_days > 7:
        effective_granularity = "1d"
    elif effective_granularity == "1w" and span_days <= 1:
        effective_granularity = "1h" if effective_preset == "today" else "1d"

    return start_date, end_date, effective_granularity


def _build_contiguous_buckets(
    *,
    start_date: date,
    end_date: date,
    granularity: UsageGranularity,
    tz: ZoneInfo,
    now_local: datetime,
) -> tuple[list[_MutableBucket], datetime, datetime]:
    buckets: list[_MutableBucket] = []
    now_utc = now_local.astimezone(timezone.utc)
    span_days = (end_date - start_date).days + 1

    if granularity == "1h":
        query_start_local = datetime.combine(start_date, time.min, tzinfo=tz)
        cursor_utc = query_start_local.astimezone(timezone.utc)
        if end_date == now_local.date():
            current_hour_start_utc = now_local.replace(
                minute=0, second=0, microsecond=0
            ).astimezone(timezone.utc)
            end_utc = current_hour_start_utc + timedelta(hours=1)
        else:
            query_end_local = datetime.combine(end_date + timedelta(days=1), time.min, tzinfo=tz)
            end_utc = query_end_local.astimezone(timezone.utc)

        start_utc = cursor_utc
        while cursor_utc < end_utc:
            next_utc = cursor_utc + timedelta(hours=1)
            b_start_local = cursor_utc.astimezone(tz)
            b_end_local = next_utc.astimezone(tz)
            label = (
                b_start_local.strftime("%H:00")
                if span_days == 1
                else b_start_local.strftime("%m-%d %H:00")
            )
            buckets.append(
                _MutableBucket(
                    start_local=b_start_local,
                    end_local=b_end_local,
                    label=label,
                    is_in_progress=(cursor_utc <= now_utc < next_utc),
                )
            )
            cursor_utc = next_utc
        return buckets, start_utc, end_utc

    if granularity == "1d":
        cursor_day = start_date
        while cursor_day <= end_date:
            b_start_local = datetime.combine(cursor_day, time.min, tzinfo=tz)
            b_end_local = datetime.combine(cursor_day + timedelta(days=1), time.min, tzinfo=tz)
            buckets.append(
                _MutableBucket(
                    start_local=b_start_local,
                    end_local=b_end_local,
                    label=cursor_day.isoformat(),
                    is_in_progress=(cursor_day == now_local.date()),
                )
            )
            cursor_day += timedelta(days=1)
        start_utc = datetime.combine(start_date, time.min, tzinfo=tz).astimezone(timezone.utc)
        end_utc = datetime.combine(end_date + timedelta(days=1), time.min, tzinfo=tz).astimezone(timezone.utc)
        return buckets, start_utc, end_utc

    # granularity == "1w" (Monday-aligned calendar weeks, clamped to queried range)
    first_monday = start_date - timedelta(days=start_date.weekday())
    cursor_week = first_monday
    while cursor_week <= end_date:
        week_end_exclusive = cursor_week + timedelta(days=7)
        week_last_day = cursor_week + timedelta(days=6)
        effective_start = max(cursor_week, start_date)
        effective_end = min(week_last_day, end_date)
        b_start_local = datetime.combine(effective_start, time.min, tzinfo=tz)
        b_end_local = datetime.combine(effective_end + timedelta(days=1), time.min, tzinfo=tz)
        label = (
            effective_start.strftime("%m-%d")
            if effective_start == effective_end
            else f"{effective_start.strftime('%m-%d')}~{effective_end.strftime('%m-%d')}"
        )
        buckets.append(
            _MutableBucket(
                start_local=b_start_local,
                end_local=b_end_local,
                label=label,
                is_in_progress=(effective_start <= now_local.date() <= effective_end),
            )
        )
        cursor_week = week_end_exclusive

    query_start_utc = datetime.combine(start_date, time.min, tzinfo=tz).astimezone(timezone.utc)
    query_end_utc = datetime.combine(end_date + timedelta(days=1), time.min, tzinfo=tz).astimezone(timezone.utc)
    return buckets, query_start_utc, query_end_utc


def _find_bucket_index(
    buckets: list[_MutableBucket],
    *,
    ts_utc: datetime,
) -> int | None:
    lo = 0
    hi = len(buckets) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        bucket = buckets[mid]
        b_start_utc = bucket.start_local.astimezone(timezone.utc)
        b_end_utc = bucket.end_local.astimezone(timezone.utc)
        if ts_utc < b_start_utc:
            hi = mid - 1
        elif ts_utc >= b_end_utc:
            lo = mid + 1
        else:
            return mid
    return None


def current_quota_month_utc_bounds(now_utc: datetime) -> tuple[datetime, datetime]:
    """Return canonical UTC calendar-month bounds shared by quota enforcement and usage UI."""
    utc_now = now_utc.astimezone(timezone.utc)
    month_start_date = utc_now.date().replace(day=1)
    if month_start_date.month == 12:
        next_month_date = date(month_start_date.year + 1, 1, 1)
    else:
        next_month_date = date(month_start_date.year, month_start_date.month + 1, 1)
    start_utc = datetime.combine(month_start_date, time.min, tzinfo=timezone.utc)
    end_utc = datetime.combine(next_month_date, time.min, tzinfo=timezone.utc)
    return start_utc, end_utc


def _sanitize_csv_cell(value: object) -> str:
    text = str(value)
    if text and text[0] in _FORMULA_TRIGGER_PREFIXES:
        return f"'{text}"
    return text


class UsageAnalyticsService:
    def __init__(self, *, repository: LLMSettingsRepository | None = None) -> None:
        self._repository = repository or LLMSettingsRepository()

    async def get_analytics(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        preset: UsageTimePreset | None = None,
        start: str | None = None,
        end: str | None = None,
        granularity: UsageGranularity | None = None,
        tz_name: str | None = None,
        source: str | None = None,
        purpose: str | None = None,
        model: str | None = None,
        now_utc: datetime | None = None,
    ) -> UsageAnalyticsResponse:
        normalized_source = self._normalize_source(source)
        normalized_purpose = self._normalize_purpose(purpose)
        normalized_model = (model or "").strip() or None
        if normalized_model == "all":
            normalized_model = None

        tz_label, tz = resolve_timezone(tz_name)
        effective_now_utc = (now_utc or datetime.now(timezone.utc)).astimezone(timezone.utc)
        now_local = effective_now_utc.astimezone(tz)

        start_date, end_date, effective_granularity = resolve_date_range_and_granularity(
            now_local=now_local,
            preset=preset,
            start=start,
            end=end,
            granularity=granularity,
        )
        buckets, query_start_utc, query_end_utc = _build_contiguous_buckets(
            start_date=start_date,
            end_date=end_date,
            granularity=effective_granularity,
            tz=tz,
            now_local=now_local,
        )

        rows = await self._repository.list_usage_rows(
            db,
            user_id=user_id,
            start_utc=query_start_utc,
            end_utc=query_end_utc,
            source=normalized_source,
            purpose=normalized_purpose,
            model=normalized_model,
        )
        available_models = await self._repository.list_distinct_user_models(db, user_id=user_id)
        has_any_history = bool(rows) or await self._repository.has_any_usage_history(
            db,
            user_id=user_id,
        )

        total_input = 0
        total_output = 0
        total_reasoning = 0
        total_cache_hit = 0
        total_tokens = 0
        total_requests = 0
        total_cost = Decimal("0")
        total_byok_tokens = 0
        total_unreported = 0

        purpose_totals: dict[UsagePurpose, tuple[int, int]] = {
            item: (0, 0) for item in VALID_PURPOSES
        }
        source_totals: dict[UsageCredentialSource, tuple[int, int]] = {
            "platform": (0, 0),
            "byok": (0, 0),
        }

        for row in rows:
            created = row.created_at
            if created.tzinfo is None:
                created_utc = created.replace(tzinfo=timezone.utc)
            else:
                created_utc = created.astimezone(timezone.utc)

            row_input = max(0, int(row.input_tokens or 0))
            row_output = max(0, int(row.output_tokens or 0))
            row_reasoning = max(0, int(row.reasoning_tokens or 0))
            row_cache_hit = max(0, int(row.cache_hit_tokens or 0))
            row_total = max(0, int(row.total_tokens or 0))
            row_cost = Decimal(str(row.estimated_cost_usd or 0))
            is_byok = row.credential_source == "byok"
            is_unreported = not bool(row.usage_reported)

            total_input += row_input
            total_output += row_output
            total_reasoning += row_reasoning
            total_cache_hit += row_cache_hit
            total_tokens += row_total
            total_requests += 1
            total_cost += row_cost
            if is_byok:
                total_byok_tokens += row_total
            if is_unreported:
                total_unreported += 1

            if row.purpose in purpose_totals:
                p_key: UsagePurpose = row.purpose  # type: ignore[assignment]
                prev_tok, prev_req = purpose_totals[p_key]
                purpose_totals[p_key] = (prev_tok + row_total, prev_req + 1)

            s_key: UsageCredentialSource = "byok" if is_byok else "platform"
            prev_s_tok, prev_s_req = source_totals[s_key]
            source_totals[s_key] = (prev_s_tok + row_total, prev_s_req + 1)

            idx = _find_bucket_index(buckets, ts_utc=created_utc)
            if idx is not None:
                bucket = buckets[idx]
                bucket.input_tokens += row_input
                bucket.output_tokens += row_output
                bucket.reasoning_tokens += row_reasoning
                bucket.cache_hit_tokens += row_cache_hit
                bucket.total_tokens += row_total
                bucket.request_count += 1
                bucket.estimated_cost_usd += row_cost
                if is_byok:
                    bucket.byok_tokens += row_total
                else:
                    bucket.platform_tokens += row_total
                if is_unreported:
                    bucket.unreported_usage_requests += 1

        # Platform monthly quota summary (canonical UTC month aligned with runtime enforcement)
        pref = await self._repository.get_preference(db, user_id=user_id)
        month_start_utc, month_end_utc = current_quota_month_utc_bounds(effective_now_utc)
        monthly_platform_used = await self._repository.sum_platform_tokens_in_range(
            db,
            user_id=user_id,
            start_utc=month_start_utc,
            end_utc=month_end_utc,
        )
        limit_tokens = (
            int(pref.platform_monthly_token_limit)
            if pref is not None and pref.platform_monthly_token_limit is not None and pref.platform_monthly_token_limit > 0
            else None
        )
        usage_ratio = (
            round(monthly_platform_used / limit_tokens, 4) if limit_tokens is not None else None
        )

        series = [
            UsageBucketPoint(
                bucket_start=b.start_local.isoformat(),
                bucket_label=b.label,
                is_in_progress=b.is_in_progress,
                input_tokens=b.input_tokens,
                output_tokens=b.output_tokens,
                reasoning_tokens=b.reasoning_tokens,
                cache_hit_tokens=b.cache_hit_tokens,
                total_tokens=b.total_tokens,
                request_count=b.request_count,
                estimated_cost_usd=float(round(b.estimated_cost_usd, 6)),
                platform_tokens=b.platform_tokens,
                byok_tokens=b.byok_tokens,
                unreported_usage_requests=b.unreported_usage_requests,
            )
            for b in buckets
        ]

        byok_ratio = round(total_byok_tokens / total_tokens, 4) if total_tokens > 0 else 0.0
        cache_hit_ratio = (
            round(min(total_cache_hit, total_input) / total_input, 4) if total_input > 0 else 0.0
        )

        return UsageAnalyticsResponse(
            timezone=tz_label,
            granularity=effective_granularity,
            range_start=start_date.isoformat(),
            range_end=end_date.isoformat(),
            kpis=UsageKpis(
                total_tokens=total_tokens,
                input_tokens=total_input,
                output_tokens=total_output,
                reasoning_tokens=total_reasoning,
                cache_hit_tokens=total_cache_hit,
                total_requests=total_requests,
                estimated_cost_usd=float(round(total_cost, 6)),
                byok_token_ratio=byok_ratio,
                cache_hit_ratio=cache_hit_ratio,
                unreported_usage_requests=total_unreported,
                has_any_history=has_any_history,
            ),
            quota=UsageQuotaSummary(
                has_platform_quota=limit_tokens is not None,
                period_label="本月 (UTC)",
                used_tokens=monthly_platform_used,
                limit_tokens=limit_tokens,
                usage_ratio=usage_ratio,
            ),
            series=series,
            breakdown_by_purpose=[
                PurposeBreakdownItem(purpose=p, tokens=tok, requests=req)
                for p, (tok, req) in purpose_totals.items()
            ],
            breakdown_by_source=[
                SourceBreakdownItem(source="byok", tokens=source_totals["byok"][0], requests=source_totals["byok"][1]),
                SourceBreakdownItem(
                    source="platform",
                    tokens=source_totals["platform"][0],
                    requests=source_totals["platform"][1],
                ),
            ],
            available_models=available_models,
        )

    async def export_csv(
        self,
        *,
        db: AsyncSession,
        user_id: int,
        preset: UsageTimePreset | None = None,
        start: str | None = None,
        end: str | None = None,
        granularity: UsageGranularity | None = None,
        tz_name: str | None = None,
        source: str | None = None,
        purpose: str | None = None,
        model: str | None = None,
        now_utc: datetime | None = None,
    ) -> tuple[str, bytes]:
        analytics = await self.get_analytics(
            db=db,
            user_id=user_id,
            preset=preset,
            start=start,
            end=end,
            granularity=granularity,
            tz_name=tz_name,
            source=source,
            purpose=purpose,
            model=model,
            now_utc=now_utc,
        )
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(
            [
                "time_bucket",
                "bucket_start",
                "in_progress",
                "input_tokens",
                "output_tokens",
                "reasoning_tokens",
                "cache_hit_tokens",
                "total_tokens",
                "request_count",
                "platform_tokens",
                "byok_tokens",
                "unreported_usage_requests",
                "estimated_cost_usd",
            ]
        )
        for point in analytics.series:
            writer.writerow(
                [
                    _sanitize_csv_cell(point.bucket_label),
                    _sanitize_csv_cell(point.bucket_start),
                    "true" if point.is_in_progress else "false",
                    point.input_tokens,
                    point.output_tokens,
                    point.reasoning_tokens,
                    point.cache_hit_tokens,
                    point.total_tokens,
                    point.request_count,
                    point.platform_tokens,
                    point.byok_tokens,
                    point.unreported_usage_requests,
                    f"{point.estimated_cost_usd:.6f}",
                ]
            )
        filename = f"echomate-usage-{analytics.range_start}-to-{analytics.range_end}.csv"
        csv_bytes = ("\ufeff" + buffer.getvalue()).encode("utf-8")
        return filename, csv_bytes

    @staticmethod
    def _normalize_source(source: str | None) -> str | None:
        if not source or source.strip().lower() in {"", "all"}:
            return None
        cleaned = source.strip().lower()
        if cleaned not in {"platform", "byok"}:
            raise ValidationError("凭证来源筛选参数无效", code="INVALID_SOURCE_FILTER")
        return cleaned

    @staticmethod
    def _normalize_purpose(purpose: str | None) -> str | None:
        if not purpose or purpose.strip().lower() in {"", "all"}:
            return None
        cleaned = purpose.strip()
        if cleaned not in VALID_PURPOSES:
            raise ValidationError("业务场景筛选参数无效", code="INVALID_PURPOSE_FILTER")
        return cleaned


usage_analytics_service = UsageAnalyticsService()
