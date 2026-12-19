from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import replace
from typing import Literal

import httpx
from pydantic import BaseModel

from app.core.config import settings
from app.llm_gateway.application.resilient_client import ResilientLLMClient
from app.llm_gateway.contracts import (
    LLMCallContext,
    LLMClient,
    LLMMessage,
    LLMOptions,
    LLMProvider,
    LLMPurposePolicy,
    LLMResponse,
    LLMUsage,
    LLMUserRouteDecision,
    LLMUserRouteHooks,
    LLMUserRouteOverride,
    StructuredLLMResponse,
)
from app.llm_gateway.errors import (
    LLMAuthenticationError,
    LLMConfigurationError,
    LLMInvocationError,
    LLMQuotaError,
    LLMRateLimitError,
    LLMRuntimeStateError,
    LLMTimeoutError,
    LLMTransportError,
)
from app.llm_gateway.infrastructure.deepseek_http import (
    DeepSeekHTTPProvider,
    DeepSeekThinkingMode,
)
from app.llm_gateway.infrastructure.multimodal_http import (
    OpenAICompatibleMultimodalProvider,
)


logger = logging.getLogger(__name__)

type LLMRuntimeState = Literal["new", "started", "closed"]
type RuntimeFactory = Callable[[], Awaitable[tuple[LLMClient, Callable[[], Awaitable[None]]]]]

DEEPSEEK_THINKING_MODE: DeepSeekThinkingMode = "enabled"
SCREEN_PROACTIVE_PURPOSE = "screen_proactive_runtime"
DEFAULT_CHARACTER_RUNTIME_MAX_OUTPUT_TOKENS = 8192
DEFAULT_BACKGROUND_MAX_OUTPUT_TOKENS = 4096

_FALLBACK_ELIGIBLE_ERRORS = (
    LLMAuthenticationError,
    LLMQuotaError,
    LLMRateLimitError,
    LLMTimeoutError,
    LLMTransportError,
    LLMInvocationError,
    LLMConfigurationError,
)


class PurposeRoutedLLMClient:
    """Routes LLM calls to purpose-specific clients while sharing lifecycle management."""

    def __init__(
        self,
        *,
        default_client: LLMClient,
        purpose_clients: Mapping[str, LLMClient] | None = None,
    ) -> None:
        self._default_client = default_client
        self._purpose_clients = dict(purpose_clients or {})

    def _resolve_client(self, context: LLMCallContext) -> LLMClient:
        return self._purpose_clients.get(context.purpose, self._default_client)

    async def complete(
        self,
        messages: Sequence[LLMMessage],
        *,
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> LLMResponse:
        return await self._resolve_client(context).complete(
            messages,
            context=context,
            options=options,
        )

    async def complete_structured[T: BaseModel](
        self,
        messages: Sequence[LLMMessage],
        *,
        schema: type[T],
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> StructuredLLMResponse[T]:
        return await self._resolve_client(context).complete_structured(
            messages,
            schema=schema,
            context=context,
            options=options,
        )


class _UserHookRoutedLLMClient:
    """Applies injected user-level BYOK routing, fallback, quota check, and usage ledger hooks."""

    def __init__(
        self,
        *,
        platform_client: LLMClient,
        http_client: httpx.AsyncClient,
        use_injected_http_client: bool,
        default_policy: LLMPurposePolicy,
        purpose_policies: Mapping[str, LLMPurposePolicy],
        get_hooks: Callable[[], LLMUserRouteHooks | None],
    ) -> None:
        self._platform_client = platform_client
        self._http_client = http_client
        self._use_injected_http_client = use_injected_http_client
        self._default_policy = default_policy
        self._purpose_policies = dict(purpose_policies)
        self._get_hooks = get_hooks

    @staticmethod
    def _is_ssrf_blocked(exc: Exception) -> bool:
        if getattr(exc, "code", None) == "SSRF_BLOCKED":
            return True
        cause = getattr(exc, "__cause__", None)
        return getattr(cause, "code", None) == "SSRF_BLOCKED"

    async def complete(
        self,
        messages: Sequence[LLMMessage],
        *,
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> LLMResponse:
        hooks = self._get_hooks()
        if hooks is None or context.user_id is None:
            return await self._platform_client.complete(
                messages,
                context=context,
                options=options,
            )

        decision = await hooks.resolve_route(user_id=context.user_id, purpose=context.purpose)
        if decision.override is not None:
            started = time.perf_counter()
            try:
                byok_client = await self._build_override_client(
                    override=decision.override,
                    purpose=context.purpose,
                    hooks=hooks,
                )
                response = await byok_client.complete(messages, context=context, options=options)
                await self._safe_record_usage(
                    hooks=hooks,
                    context=context,
                    source="byok",
                    provider_name=str(
                        response.metadata.get("provider")
                        or decision.override.provider_preset
                        or "byok"
                    ),
                    model=response.model or decision.override.model,
                    usage=response.usage,
                    latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
                )
                return response
            except Exception as exc:
                is_ssrf = self._is_ssrf_blocked(exc)
                if not isinstance(exc, _FALLBACK_ELIGIBLE_ERRORS) and not is_ssrf:
                    raise
                await hooks.record_slot_error(
                    user_id=context.user_id,
                    slot=decision.slot,
                    error=exc,
                    secret=decision.override.api_key,
                )
                if not (decision.fallback_to_platform_enabled and decision.platform_default_available):
                    if is_ssrf:
                        cause = getattr(exc, "__cause__", None)
                        msg = str(cause) if getattr(cause, "code", None) == "SSRF_BLOCKED" else str(exc)
                        raise LLMConfigurationError(msg) from exc
                    raise
                logger.warning(
                    "BYOK call failed; falling back to platform default user_id=%s slot=%s error=%s",
                    context.user_id,
                    decision.slot,
                    type(exc).__name__,
                )

        self._ensure_platform_default_available(decision)
        self._enforce_platform_quota(decision)
        started = time.perf_counter()
        response = await self._platform_client.complete(
            messages,
            context=context,
            options=options,
        )
        await self._safe_record_usage(
            hooks=hooks,
            context=context,
            source="platform",
            provider_name=str(response.metadata.get("provider") or "platform"),
            model=response.model or self._policy_for(context.purpose).model,
            usage=response.usage,
            latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
        )
        return response

    async def complete_structured[T: BaseModel](
        self,
        messages: Sequence[LLMMessage],
        *,
        schema: type[T],
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> StructuredLLMResponse[T]:
        hooks = self._get_hooks()
        if hooks is None or context.user_id is None:
            return await self._platform_client.complete_structured(
                messages,
                schema=schema,
                context=context,
                options=options,
            )

        decision = await hooks.resolve_route(user_id=context.user_id, purpose=context.purpose)
        if decision.override is not None:
            started = time.perf_counter()
            try:
                byok_client = await self._build_override_client(
                    override=decision.override,
                    purpose=context.purpose,
                    hooks=hooks,
                )
                response = await byok_client.complete_structured(
                    messages,
                    schema=schema,
                    context=context,
                    options=options,
                )
                await self._safe_record_usage(
                    hooks=hooks,
                    context=context,
                    source="byok",
                    provider_name=str(
                        response.metadata.get("provider")
                        or decision.override.provider_preset
                        or "byok"
                    ),
                    model=response.model or decision.override.model,
                    usage=response.usage,
                    latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
                )
                return response
            except Exception as exc:
                is_ssrf = self._is_ssrf_blocked(exc)
                if not isinstance(exc, _FALLBACK_ELIGIBLE_ERRORS) and not is_ssrf:
                    raise
                await hooks.record_slot_error(
                    user_id=context.user_id,
                    slot=decision.slot,
                    error=exc,
                    secret=decision.override.api_key,
                )
                if not (decision.fallback_to_platform_enabled and decision.platform_default_available):
                    if is_ssrf:
                        cause = getattr(exc, "__cause__", None)
                        msg = str(cause) if getattr(cause, "code", None) == "SSRF_BLOCKED" else str(exc)
                        raise LLMConfigurationError(msg) from exc
                    raise
                logger.warning(
                    "BYOK call failed; falling back to platform default user_id=%s slot=%s error=%s",
                    context.user_id,
                    decision.slot,
                    type(exc).__name__,
                )

        self._ensure_platform_default_available(decision)
        self._enforce_platform_quota(decision)
        started = time.perf_counter()
        response = await self._platform_client.complete_structured(
            messages,
            schema=schema,
            context=context,
            options=options,
        )
        await self._safe_record_usage(
            hooks=hooks,
            context=context,
            source="platform",
            provider_name=str(response.metadata.get("provider") or "platform"),
            model=response.model or self._policy_for(context.purpose).model,
            usage=response.usage,
            latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
        )
        return response

    def _policy_for(self, purpose: str) -> LLMPurposePolicy:
        return self._purpose_policies.get(purpose, self._default_policy)

    async def _build_override_client(
        self,
        *,
        override: LLMUserRouteOverride,
        purpose: str,
        hooks: LLMUserRouteHooks,
    ) -> LLMClient:
        validated_base_url = await hooks.validate_override_url(override.base_url)
        base_policy = self._policy_for(purpose)
        effective_policy = replace(
            base_policy,
            model=override.model,
            thinking_mode=base_policy.thinking_mode if override.compat_send_thinking else None,
        )
        effective_http_client = self._http_client
        if not self._use_injected_http_client:
            byok_getter = getattr(hooks, "get_byok_http_client", None)
            if callable(byok_getter):
                candidate = byok_getter()
                if isinstance(candidate, httpx.AsyncClient):
                    effective_http_client = candidate
        if override.slot == "vision_observation":
            provider: LLMProvider = OpenAICompatibleMultimodalProvider(
                api_key=override.api_key,
                base_url=validated_base_url,
                http_client=effective_http_client,
                provider_name=f"byok_{override.provider_preset or 'vision'}",
                api_key_env_name="USER_VISION_API_KEY",
                send_response_format_json=override.compat_json_object,
                follow_redirects=False,
            )
        else:
            provider = DeepSeekHTTPProvider(
                api_key=override.api_key,
                base_url=validated_base_url,
                http_client=effective_http_client,
                thinking_mode=effective_policy.thinking_mode if override.compat_send_thinking else None,
                send_thinking=override.compat_send_thinking,
                send_response_format_json=override.compat_json_object,
                strict_usage=(override.provider_preset == "deepseek"),
                provider_name=f"byok_{override.provider_preset or 'custom'}",
                follow_redirects=False,
            )
        return ResilientLLMClient(
            provider=provider,
            default_policy=effective_policy,
            purpose_policies={purpose: effective_policy},
        )

    @staticmethod
    def _ensure_platform_default_available(decision: LLMUserRouteDecision) -> None:
        if not decision.platform_default_available:
            raise LLMConfigurationError(
                "当前服务端未配置平台默认模型密钥，请在设置「模型与密钥」中配置自定义 API Key。",
                details={
                    "slot": decision.slot,
                    "reason": "platform_llm_unavailable",
                },
            )

    @staticmethod
    def _enforce_platform_quota(decision: LLMUserRouteDecision) -> None:
        if decision.platform_quota_exceeded:
            raise LLMQuotaError(
                "平台默认额度已用尽，请在个人设置「模型与密钥」中配置自定义 API Key 继续使用。",
                details={
                    "used_tokens": decision.platform_quota_used,
                    "limit_tokens": decision.platform_quota_limit,
                },
            )

    @staticmethod
    async def _safe_record_usage(
        *,
        hooks: LLMUserRouteHooks,
        context: LLMCallContext,
        source: Literal["platform", "byok"],
        provider_name: str,
        model: str,
        usage: LLMUsage | None,
        latency_ms: int,
    ) -> None:
        if context.user_id is None:
            return
        await hooks.record_usage(
            user_id=context.user_id,
            purpose=context.purpose,
            credential_source=source,
            provider_name=provider_name,
            model=model,
            usage=usage,
            trace_id=context.trace_id,
            latency_ms=latency_ms,
        )


class LLMRuntime:
    def __init__(self, *, factory: RuntimeFactory) -> None:
        self._factory = factory
        self._state: LLMRuntimeState = "new"
        self._starting = False
        self._closing_resources = False
        self._active_calls = 0
        self._delegate: LLMClient | None = None
        self._close_resources: Callable[[], Awaitable[None]] | None = None
        self._condition = asyncio.Condition()
        self._user_hooks: LLMUserRouteHooks | None = None
        self._client = _RuntimeClient(self)

    @property
    def client(self) -> LLMClient:
        return self._client

    @property
    def state(self) -> LLMRuntimeState:
        return self._state

    def set_user_hooks(self, hooks: LLMUserRouteHooks | None) -> None:
        self._user_hooks = hooks

    def get_user_hooks(self) -> LLMUserRouteHooks | None:
        return self._user_hooks

    async def startup(self) -> None:
        async with self._condition:
            while self._starting:
                await self._condition.wait()
            if self._state == "started":
                return
            if self._state == "closed":
                raise LLMRuntimeStateError("closed LLM runtime cannot be restarted")
            self._starting = True

        try:
            delegate, close_resources = await self._factory()
        except BaseException:
            async with self._condition:
                self._starting = False
                self._state = "closed"
                self._condition.notify_all()
            raise

        async with self._condition:
            self._delegate = delegate
            self._close_resources = close_resources
            self._starting = False
            self._state = "started"
            self._condition.notify_all()

    async def shutdown(self) -> None:
        close_resources: Callable[[], Awaitable[None]] | None
        async with self._condition:
            while self._starting:
                await self._condition.wait()
            while self._closing_resources:
                await self._condition.wait()
            if self._state == "closed" and self._close_resources is None:
                return
            self._state = "closed"
            while self._active_calls:
                await self._condition.wait()
            close_resources = self._close_resources
            self._close_resources = None
            self._delegate = None
            self._closing_resources = close_resources is not None
            self._condition.notify_all()
        if close_resources is not None:
            try:
                close_task = asyncio.create_task(close_resources())
                try:
                    await asyncio.shield(close_task)
                except asyncio.CancelledError:
                    await asyncio.shield(close_task)
                    raise
            finally:
                async with self._condition:
                    self._closing_resources = False
                    self._condition.notify_all()

    async def _enter_call(self) -> LLMClient:
        async with self._condition:
            if self._state != "started" or self._delegate is None:
                raise LLMRuntimeStateError("LLM runtime is not started")
            self._active_calls += 1
            return self._delegate

    async def _exit_call(self) -> None:
        async with self._condition:
            self._active_calls -= 1
            self._condition.notify_all()


class _RuntimeClient:
    def __init__(self, runtime: LLMRuntime) -> None:
        self._runtime = runtime

    async def complete(
        self,
        messages: Sequence[LLMMessage],
        *,
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> LLMResponse:
        delegate = await self._runtime._enter_call()
        try:
            return await delegate.complete(
                messages,
                context=context,
                options=options,
            )
        finally:
            await self._runtime._exit_call()

    async def complete_structured[T: BaseModel](
        self,
        messages: Sequence[LLMMessage],
        *,
        schema: type[T],
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> StructuredLLMResponse[T]:
        delegate = await self._runtime._enter_call()
        try:
            return await delegate.complete_structured(
                messages,
                schema=schema,
                context=context,
                options=options,
            )
        finally:
            await self._runtime._exit_call()


def build_llm_runtime(
    *,
    api_key: str | None = None,
    base_url: str | None = None,
    model: str | None = None,
    thinking_mode: DeepSeekThinkingMode | None = None,
    vision_api_key: str | None = None,
    vision_base_url: str | None = None,
    vision_model: str | None = None,
    purpose_policies: Mapping[str, LLMPurposePolicy] | None = None,
    http_async_client: httpx.AsyncClient | None = None,
    user_hooks: LLMUserRouteHooks | None = None,
) -> LLMRuntime:
    effective_api_key = settings.DEEPSEEK_API_KEY if api_key is None else api_key
    effective_base_url = settings.DEEPSEEK_BASE_URL if base_url is None else base_url
    effective_model = settings.DEEPSEEK_CHAT_MODEL if model is None else model
    effective_thinking_mode = DEEPSEEK_THINKING_MODE if thinking_mode is None else thinking_mode
    effective_vision_api_key = (
        settings.QWEN_VL_API_KEY if vision_api_key is None else vision_api_key
    )
    effective_vision_base_url = (
        settings.QWEN_VL_BASE_URL if vision_base_url is None else vision_base_url
    )
    effective_vision_model = settings.QWEN_VL_MODEL if vision_model is None else vision_model

    default_policy = LLMPurposePolicy(
        model=effective_model,
        timeout_seconds=30.0,
        max_retries=3,
        default_max_output_tokens=DEFAULT_CHARACTER_RUNTIME_MAX_OUTPUT_TOKENS,
        structured_repair_retries=1,
        thinking_mode=effective_thinking_mode,
    )
    screen_vision_policy = LLMPurposePolicy(
        model=effective_vision_model,
        timeout_seconds=25.0,
        max_retries=1,
        structured_repair_retries=1,
    )
    policies = {
        "character_runtime": default_policy,
        "memory_extraction": LLMPurposePolicy(
            model=effective_model,
            timeout_seconds=20.0,
            max_retries=0,
            default_max_output_tokens=DEFAULT_BACKGROUND_MAX_OUTPUT_TOKENS,
            structured_repair_retries=1,
            thinking_mode="disabled",
        ),
        "history_conversation_summary": LLMPurposePolicy(
            model=effective_model,
            timeout_seconds=60.0,
            max_retries=1,
            default_max_output_tokens=DEFAULT_BACKGROUND_MAX_OUTPUT_TOKENS,
            structured_repair_retries=1,
            thinking_mode="disabled",
        ),
        SCREEN_PROACTIVE_PURPOSE: screen_vision_policy,
        **dict(purpose_policies or {}),
    }

    runtime_holder: list[LLMRuntime] = []

    async def create_client() -> tuple[LLMClient, Callable[[], Awaitable[None]]]:
        return await _build_native_client(
            api_key=effective_api_key,
            base_url=effective_base_url,
            thinking_mode=effective_thinking_mode,
            vision_api_key=effective_vision_api_key,
            vision_base_url=effective_vision_base_url,
            default_policy=default_policy,
            purpose_policies=policies,
            http_async_client=http_async_client,
            get_hooks=lambda: runtime_holder[0].get_user_hooks() if runtime_holder else None,
        )

    runtime = LLMRuntime(factory=create_client)
    runtime_holder.append(runtime)
    if user_hooks is not None:
        runtime.set_user_hooks(user_hooks)
    return runtime


async def _build_native_client(
    *,
    api_key: str,
    base_url: str,
    thinking_mode: DeepSeekThinkingMode,
    vision_api_key: str,
    vision_base_url: str,
    default_policy: LLMPurposePolicy,
    purpose_policies: Mapping[str, LLMPurposePolicy],
    http_async_client: httpx.AsyncClient | None,
    get_hooks: Callable[[], LLMUserRouteHooks | None],
) -> tuple[LLMClient, Callable[[], Awaitable[None]]]:
    async_client = http_async_client or httpx.AsyncClient(
        timeout=httpx.Timeout(None, connect=10.0),
        limits=httpx.Limits(
            max_connections=64,
            max_keepalive_connections=20,
            keepalive_expiry=60.0,
        ),
    )
    owns_async_client = http_async_client is None
    try:
        deepseek_provider = DeepSeekHTTPProvider(
            api_key=api_key,
            base_url=base_url,
            thinking_mode=thinking_mode,
            http_client=async_client,
            allow_missing_api_key=True,
        )
        default_client = _build_resilient_client(
            provider=deepseek_provider,
            default_policy=default_policy,
            purpose_policies=purpose_policies,
        )
        vision_provider = OpenAICompatibleMultimodalProvider(
            api_key=vision_api_key,
            base_url=vision_base_url,
            http_client=async_client,
        )
        vision_policy = purpose_policies.get(SCREEN_PROACTIVE_PURPOSE, default_policy)
        vision_client = _build_resilient_client(
            provider=vision_provider,
            default_policy=vision_policy,
            purpose_policies={SCREEN_PROACTIVE_PURPOSE: vision_policy},
        )
        platform_client: LLMClient = PurposeRoutedLLMClient(
            default_client=default_client,
            purpose_clients={SCREEN_PROACTIVE_PURPOSE: vision_client},
        )
        client: LLMClient = _UserHookRoutedLLMClient(
            platform_client=platform_client,
            http_client=async_client,
            use_injected_http_client=not owns_async_client,
            default_policy=default_policy,
            purpose_policies=purpose_policies,
            get_hooks=get_hooks,
        )
    except BaseException:
        if owns_async_client:
            await async_client.aclose()
        raise

    async def close_resources() -> None:
        hooks = get_hooks()
        if hooks is not None:
            aclose_fn = getattr(hooks, "aclose", None)
            if callable(aclose_fn):
                await aclose_fn()
        if owns_async_client:
            await async_client.aclose()

    return client, close_resources


def _build_resilient_client(
    *,
    provider: LLMProvider,
    default_policy: LLMPurposePolicy,
    purpose_policies: Mapping[str, LLMPurposePolicy],
) -> LLMClient:
    return ResilientLLMClient(
        provider=provider,
        default_policy=default_policy,
        purpose_policies=purpose_policies,
    )


__all__ = [
    "LLMRuntime",
    "LLMRuntimeState",
    "PurposeRoutedLLMClient",
    "SCREEN_PROACTIVE_PURPOSE",
    "build_llm_runtime",
]
