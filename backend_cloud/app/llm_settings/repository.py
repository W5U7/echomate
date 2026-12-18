from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from sqlalchemy import Select, delete, distinct, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.llm_settings import LLMUsageLedger, UserLLMPreference, UserLLMSlotConfig


class LLMSettingsRepository:
    async def get_preference(
        self,
        db: AsyncSession,
        *,
        user_id: int,
    ) -> UserLLMPreference | None:
        stmt = select(UserLLMPreference).where(UserLLMPreference.user_id == user_id)
        return (await db.execute(stmt)).scalars().first()

    async def upsert_preference(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        fallback_to_platform_enabled: bool,
        platform_monthly_token_limit: int | None | object = ...,
    ) -> UserLLMPreference:
        pref = await self.get_preference(db, user_id=user_id)
        if pref is None:
            pref = UserLLMPreference(
                user_id=user_id,
                fallback_to_platform_enabled=fallback_to_platform_enabled,
                platform_monthly_token_limit=(
                    None
                    if platform_monthly_token_limit is ...
                    else platform_monthly_token_limit  # type: ignore[arg-type]
                ),
            )
            db.add(pref)
        else:
            pref.fallback_to_platform_enabled = fallback_to_platform_enabled
            if platform_monthly_token_limit is not ...:
                pref.platform_monthly_token_limit = platform_monthly_token_limit  # type: ignore[assignment]
        await db.flush()
        return pref

    async def list_slot_configs(
        self,
        db: AsyncSession,
        *,
        user_id: int,
    ) -> list[UserLLMSlotConfig]:
        stmt = (
            select(UserLLMSlotConfig)
            .where(UserLLMSlotConfig.user_id == user_id)
            .order_by(UserLLMSlotConfig.slot.asc())
        )
        return list((await db.execute(stmt)).scalars().all())

    async def get_slot_config(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        slot: str,
    ) -> UserLLMSlotConfig | None:
        stmt = select(UserLLMSlotConfig).where(
            UserLLMSlotConfig.user_id == user_id,
            UserLLMSlotConfig.slot == slot,
        )
        return (await db.execute(stmt)).scalars().first()

    async def save_slot_config(
        self,
        db: AsyncSession,
        *,
        record: UserLLMSlotConfig,
    ) -> UserLLMSlotConfig:
        db.add(record)
        await db.flush()
        return record

    async def delete_slot_config(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        slot: str,
    ) -> bool:
        existing = await self.get_slot_config(db, user_id=user_id, slot=slot)
        if existing is None:
            return False
        await db.execute(
            delete(UserLLMSlotConfig).where(
                UserLLMSlotConfig.user_id == user_id,
                UserLLMSlotConfig.slot == slot,
            )
        )
        await db.flush()
        return True

    async def insert_usage_ledger(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        purpose: str,
        slot: str,
        credential_source: str,
        provider_name: str,
        model: str,
        trace_id: str | None,
        input_tokens: int,
        output_tokens: int,
        reasoning_tokens: int,
        cache_hit_tokens: int,
        cache_miss_tokens: int,
        total_tokens: int,
        usage_reported: bool,
        estimated_cost_usd: Decimal,
        latency_ms: int | None,
        created_at: datetime | None = None,
    ) -> LLMUsageLedger:
        row = LLMUsageLedger(
            user_id=user_id,
            purpose=purpose,
            slot=slot,
            credential_source=credential_source,
            provider_name=provider_name,
            model=model,
            trace_id=trace_id,
            input_tokens=max(0, int(input_tokens)),
            output_tokens=max(0, int(output_tokens)),
            reasoning_tokens=max(0, int(reasoning_tokens)),
            cache_hit_tokens=max(0, int(cache_hit_tokens)),
            cache_miss_tokens=max(0, int(cache_miss_tokens)),
            total_tokens=max(0, int(total_tokens)),
            usage_reported=bool(usage_reported),
            estimated_cost_usd=estimated_cost_usd,
            latency_ms=latency_ms,
        )
        if created_at is not None:
            row.created_at = created_at
        db.add(row)
        await db.flush()
        return row

    async def list_usage_rows(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        start_utc: datetime,
        end_utc: datetime,
        source: str | None = None,
        purpose: str | None = None,
        model: str | None = None,
    ) -> list[LLMUsageLedger]:
        stmt: Select[tuple[LLMUsageLedger]] = (
            select(LLMUsageLedger)
            .where(
                LLMUsageLedger.user_id == user_id,
                LLMUsageLedger.created_at >= start_utc,
                LLMUsageLedger.created_at < end_utc,
            )
            .order_by(LLMUsageLedger.created_at.asc(), LLMUsageLedger.id.asc())
        )
        if source:
            stmt = stmt.where(LLMUsageLedger.credential_source == source)
        if purpose:
            stmt = stmt.where(LLMUsageLedger.purpose == purpose)
        if model:
            stmt = stmt.where(LLMUsageLedger.model == model)
        return list((await db.execute(stmt)).scalars().all())

    async def list_distinct_user_models(
        self,
        db: AsyncSession,
        *,
        user_id: int,
    ) -> list[str]:
        stmt = (
            select(distinct(LLMUsageLedger.model))
            .where(LLMUsageLedger.user_id == user_id)
            .order_by(LLMUsageLedger.model.asc())
        )
        rows = (await db.execute(stmt)).scalars().all()
        return [str(item) for item in rows if isinstance(item, str) and item.strip()]

    async def has_any_usage_history(
        self,
        db: AsyncSession,
        *,
        user_id: int,
    ) -> bool:
        stmt = (
            select(LLMUsageLedger.id)
            .where(LLMUsageLedger.user_id == user_id)
            .limit(1)
        )
        return (await db.execute(stmt)).scalars().first() is not None

    async def sum_platform_tokens_in_range(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        start_utc: datetime,
        end_utc: datetime,
    ) -> int:
        stmt = select(func.coalesce(func.sum(LLMUsageLedger.total_tokens), 0)).where(
            LLMUsageLedger.user_id == user_id,
            LLMUsageLedger.credential_source == "platform",
            LLMUsageLedger.created_at >= start_utc,
            LLMUsageLedger.created_at < end_utc,
        )
        result = (await db.execute(stmt)).scalars().first()
        return int(result or 0)
