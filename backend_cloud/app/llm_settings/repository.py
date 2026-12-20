from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import case, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.llm_settings import LLMUsageLedger, UserLLMSlotConfig


@dataclass(frozen=True, slots=True)
class UsageSummaryAggregates:
    today_tokens: int
    today_requests: int
    month_tokens: int
    month_requests: int
    total_tokens: int
    total_requests: int


class LLMSettingsRepository:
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
        model: str,
        input_tokens: int,
        output_tokens: int,
        reasoning_tokens: int,
        cache_hit_tokens: int,
        total_tokens: int,
        usage_reported: bool,
        created_at: datetime | None = None,
    ) -> LLMUsageLedger:
        row = LLMUsageLedger(
            user_id=user_id,
            purpose=purpose,
            model=model,
            input_tokens=max(0, int(input_tokens)),
            output_tokens=max(0, int(output_tokens)),
            reasoning_tokens=max(0, int(reasoning_tokens)),
            cache_hit_tokens=max(0, int(cache_hit_tokens)),
            total_tokens=max(0, int(total_tokens)),
            usage_reported=bool(usage_reported),
        )
        if created_at is not None:
            row.created_at = created_at
        db.add(row)
        await db.flush()
        return row

    async def get_usage_summary_aggregates(
        self,
        db: AsyncSession,
        *,
        user_id: int,
        today_start_utc: datetime,
        month_start_utc: datetime,
    ) -> UsageSummaryAggregates:
        stmt = select(
            func.coalesce(
                func.sum(
                    case(
                        (LLMUsageLedger.created_at >= today_start_utc, LLMUsageLedger.total_tokens),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case((LLMUsageLedger.created_at >= today_start_utc, 1), else_=0)
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (LLMUsageLedger.created_at >= month_start_utc, LLMUsageLedger.total_tokens),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case((LLMUsageLedger.created_at >= month_start_utc, 1), else_=0)
                ),
                0,
            ),
            func.coalesce(func.sum(LLMUsageLedger.total_tokens), 0),
            func.count(LLMUsageLedger.id),
        ).where(LLMUsageLedger.user_id == user_id)
        row = (await db.execute(stmt)).one()
        return UsageSummaryAggregates(
            today_tokens=int(row[0] or 0),
            today_requests=int(row[1] or 0),
            month_tokens=int(row[2] or 0),
            month_requests=int(row[3] or 0),
            total_tokens=int(row[4] or 0),
            total_requests=int(row[5] or 0),
        )
