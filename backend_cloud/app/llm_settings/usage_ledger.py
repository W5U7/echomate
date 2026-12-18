from __future__ import annotations

import logging
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager

from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import AsyncSessionLocal
from app.llm_gateway.contracts import LLMUsage
from app.llm_settings.presets import UsageCredentialSource, slot_for_purpose
from app.llm_settings.pricing import estimate_usage_cost_usd
from app.llm_settings.repository import LLMSettingsRepository


logger = logging.getLogger(__name__)
SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


class UsageLedgerRecorder:
    """Persists every user-attributed LLM invocation into llm_usage_ledger via short transactions."""

    def __init__(
        self,
        *,
        session_factory: SessionFactory = AsyncSessionLocal,
        repository: LLMSettingsRepository | None = None,
    ) -> None:
        self._session_factory = session_factory
        self._repository = repository or LLMSettingsRepository()

    async def record(
        self,
        *,
        user_id: int | None,
        purpose: str,
        credential_source: UsageCredentialSource,
        provider_name: str,
        model: str,
        usage: LLMUsage | None,
        trace_id: str | None = None,
        latency_ms: int | None = None,
    ) -> None:
        if user_id is None or user_id <= 0:
            return
        usage_reported = usage is not None
        input_tokens = max(0, int(usage.input_tokens or 0)) if usage is not None else 0
        output_tokens = max(0, int(usage.output_tokens or 0)) if usage is not None else 0
        reasoning_tokens = max(0, int(usage.reasoning_tokens or 0)) if usage is not None else 0
        cache_hit_tokens = (
            max(0, int(usage.prompt_cache_hit_tokens or 0)) if usage is not None else 0
        )
        cache_miss_tokens = (
            max(0, int(usage.prompt_cache_miss_tokens or 0)) if usage is not None else 0
        )
        if usage is not None and usage.total_tokens is not None:
            total_tokens = max(0, int(usage.total_tokens))
        else:
            total_tokens = input_tokens + output_tokens

        estimated_cost_usd = estimate_usage_cost_usd(
            model=model,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cache_hit_tokens=cache_hit_tokens,
        )
        slot = slot_for_purpose(purpose)

        try:
            async with self._session_factory() as db:
                await self._repository.insert_usage_ledger(
                    db,
                    user_id=user_id,
                    purpose=purpose,
                    slot=slot,
                    credential_source=credential_source,
                    provider_name=provider_name[:64] or "unknown",
                    model=(model or "unknown")[:128],
                    trace_id=trace_id[:64] if trace_id else None,
                    input_tokens=input_tokens,
                    output_tokens=output_tokens,
                    reasoning_tokens=reasoning_tokens,
                    cache_hit_tokens=cache_hit_tokens,
                    cache_miss_tokens=cache_miss_tokens,
                    total_tokens=total_tokens,
                    usage_reported=usage_reported,
                    estimated_cost_usd=estimated_cost_usd,
                    latency_ms=latency_ms,
                )
                await db.commit()
        except Exception:
            logger.exception(
                "Failed to persist LLM usage ledger user_id=%s purpose=%s source=%s",
                user_id,
                purpose,
                credential_source,
            )
