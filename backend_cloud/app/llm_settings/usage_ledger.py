from __future__ import annotations

import logging
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager

from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import AsyncSessionLocal
from app.llm_gateway.contracts import LLMUsage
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
        usage: LLMUsage | None = None,
    ) -> None:
        if user_id is None or user_id <= 0:
            return
        if usage is not None and usage.total_tokens is not None:
            total_tokens = max(0, int(usage.total_tokens))
        elif usage is not None:
            input_tokens = max(0, int(usage.input_tokens or 0))
            output_tokens = max(0, int(usage.output_tokens or 0))
            total_tokens = input_tokens + output_tokens
        else:
            total_tokens = 0

        try:
            async with self._session_factory() as db:
                await self._repository.insert_usage_ledger(
                    db,
                    user_id=user_id,
                    total_tokens=total_tokens,
                )
                await db.commit()
        except Exception:
            logger.exception(
                "Failed to persist LLM usage ledger user_id=%s",
                user_id,
            )
