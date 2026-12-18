from __future__ import annotations

import logging
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from datetime import datetime, timezone
from typing import Literal

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import AsyncSessionLocal
from app.llm_gateway.contracts import (
    LLMUsage,
    LLMUserRouteDecision,
    LLMUserRouteOverride,
)
from app.llm_gateway.public import LLMConfigurationError
from app.llm_settings.crypto import decrypt_api_key
from app.llm_settings.presets import (
    get_slot_platform_default,
    slot_for_purpose,
)
from app.llm_settings.probe import map_llm_error_to_user_feedback, redact_secret_preview
from app.llm_settings.repository import LLMSettingsRepository
from app.llm_settings.security import (
    build_ssrf_safe_async_transport,
    validate_custom_base_url_ssrf_async,
)
from app.llm_settings.usage_ledger import UsageLedgerRecorder
from app.llm_settings.usage_service import current_quota_month_utc_bounds


logger = logging.getLogger(__name__)
SessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


class DatabaseUserRouteHooks:
    """Implements LLMUserRouteHooks backed by user_llm_preferences, user_llm_slot_configs, and llm_usage_ledger."""

    def __init__(
        self,
        *,
        session_factory: SessionFactory = AsyncSessionLocal,
        repository: LLMSettingsRepository | None = None,
        ledger_recorder: UsageLedgerRecorder | None = None,
    ) -> None:
        self._session_factory = session_factory
        self._repository = repository or LLMSettingsRepository()
        self._ledger = ledger_recorder or UsageLedgerRecorder(
            session_factory=session_factory,
            repository=self._repository,
        )
        self._byok_http_client: httpx.AsyncClient | None = None

    def get_byok_http_client(self) -> httpx.AsyncClient:
        if self._byok_http_client is None or self._byok_http_client.is_closed:
            self._byok_http_client = httpx.AsyncClient(
                transport=build_ssrf_safe_async_transport(),
                timeout=httpx.Timeout(None, connect=10.0),
                follow_redirects=False,
                trust_env=False,
            )
        return self._byok_http_client

    async def aclose(self) -> None:
        if self._byok_http_client is not None and not self._byok_http_client.is_closed:
            await self._byok_http_client.aclose()
        self._byok_http_client = None

    async def resolve_route(
        self,
        *,
        user_id: int,
        purpose: str,
    ) -> LLMUserRouteDecision:
        slot = slot_for_purpose(purpose)
        platform_available = get_slot_platform_default(slot).available

        async with self._session_factory() as db:
            pref = await self._repository.get_preference(db, user_id=user_id)
            slot_cfg = await self._repository.get_slot_config(db, user_id=user_id, slot=slot)
            monthly_limit = (
                int(pref.platform_monthly_token_limit)
                if pref is not None
                and pref.platform_monthly_token_limit is not None
                and pref.platform_monthly_token_limit > 0
                else None
            )
            month_used = 0
            if monthly_limit is not None:
                start_utc, end_utc = current_quota_month_utc_bounds(datetime.now(timezone.utc))
                month_used = await self._repository.sum_platform_tokens_in_range(
                    db,
                    user_id=user_id,
                    start_utc=start_utc,
                    end_utc=end_utc,
                )

        fallback_enabled = True if pref is None else bool(pref.fallback_to_platform_enabled)
        quota_exceeded = monthly_limit is not None and month_used >= monthly_limit

        if slot_cfg is None or not slot_cfg.enabled:
            return LLMUserRouteDecision(
                slot=slot,
                fallback_to_platform_enabled=fallback_enabled,
                platform_default_available=platform_available,
                platform_quota_exceeded=quota_exceeded,
                platform_quota_used=month_used,
                platform_quota_limit=monthly_limit,
                override=None,
            )

        try:
            plaintext_key = decrypt_api_key(
                slot_cfg.encrypted_api_key,
                user_id=user_id,
                slot=slot,
            )
        except Exception as exc:
            logger.warning("Failed to decrypt stored BYOK key user_id=%s slot=%s", user_id, slot)
            if fallback_enabled and platform_available:
                return LLMUserRouteDecision(
                    slot=slot,
                    fallback_to_platform_enabled=fallback_enabled,
                    platform_default_available=platform_available,
                    platform_quota_exceeded=quota_exceeded,
                    platform_quota_used=month_used,
                    platform_quota_limit=monthly_limit,
                    override=None,
                )
            raise LLMConfigurationError("自定义 API Key 解密失败，请在个人设置中重新配置") from exc

        return LLMUserRouteDecision(
            slot=slot,
            fallback_to_platform_enabled=fallback_enabled,
            platform_default_available=platform_available,
            platform_quota_exceeded=quota_exceeded,
            platform_quota_used=month_used,
            platform_quota_limit=monthly_limit,
            override=LLMUserRouteOverride(
                slot=slot,
                provider_preset=slot_cfg.provider_preset,
                base_url=slot_cfg.base_url,
                model=slot_cfg.model,
                api_key=plaintext_key,
                compat_send_thinking=bool(slot_cfg.compat_send_thinking),
                compat_json_object=bool(slot_cfg.compat_json_object),
            ),
        )

    async def validate_override_url(self, base_url: str) -> str:
        return await validate_custom_base_url_ssrf_async(base_url)

    async def record_usage(
        self,
        *,
        user_id: int,
        purpose: str,
        credential_source: Literal["platform", "byok"],
        provider_name: str,
        model: str,
        usage: LLMUsage | None,
        trace_id: str | None = None,
        latency_ms: int | None = None,
    ) -> None:
        await self._ledger.record(
            user_id=user_id,
            purpose=purpose,
            credential_source=credential_source,
            provider_name=provider_name,
            model=model,
            usage=usage,
            trace_id=trace_id,
            latency_ms=latency_ms,
        )

    async def record_slot_error(
        self,
        *,
        user_id: int,
        slot: str,
        error: Exception,
        secret: str,
    ) -> None:
        code, message = map_llm_error_to_user_feedback(error, secret=secret)
        try:
            async with self._session_factory() as db:
                record = await self._repository.get_slot_config(db, user_id=user_id, slot=slot)
                if record is not None:
                    record.last_error_code = code[:64]
                    record.last_error_message = redact_secret_preview(message, secret=secret)[:512]
                    if code in {"AUTH_FAILED", "SSRF_BLOCKED", "MODEL_OR_ENDPOINT_NOT_FOUND"}:
                        record.verification_status = "failed"
                    await self._repository.save_slot_config(db, record=record)
                    await db.commit()
        except Exception:
            logger.debug("Unable to persist runtime slot error user_id=%s slot=%s", user_id, slot)


def build_user_llm_route_hooks(
    *,
    session_factory: SessionFactory = AsyncSessionLocal,
) -> DatabaseUserRouteHooks:
    return DatabaseUserRouteHooks(session_factory=session_factory)
