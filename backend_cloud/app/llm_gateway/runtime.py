from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import replace
from typing import Literal

import httpx
from pydantic import BaseModel

from app.llm_gateway.application.resilient_client import ResilientLLMClient, merge_llm_usage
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
_USER_SLOT_MODEL_PLACEHOLDER = "__user_slot__"

_RECORDABLE_SLOT_ERRORS = (
    LLMAuthenticationError,
    LLMQuotaError,
    LLMRateLimitError,
    LLMTimeoutError,
    LLMTransportError,
    LLMInvocationError,
    LLMConfigurationError,
)


class _UserHookRoutedLLMClient:
    """Applies injected user-level configured model slot routing and usage ledger hooks."""

    def __init__(
        self,
        *,
        http_client: httpx.AsyncClient,
        use_injected_http_client: bool,
        default_policy: LLMPurposePolicy,
        purpose_policies: Mapping[str, LLMPurposePolicy],
        get_hooks: Callable[[], LLMUserRouteHooks | None],
    ) -> None:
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

    @staticmethod
    def _require_slot_override(decision: LLMUserRouteDecision) -> LLMUserRouteOverride:
        if decision.override is not None:
            return decision.override
        slot_label = "屏幕观察视觉模型" if decision.slot == "vision_observation" else "对话模型"
        raise LLMConfigurationError(
            f"尚未配置或启用{slot_label} API Key，请前往「设置 → 模型与密钥」完成配置。",
            details={
                "slot": decision.slot,
                "reason": "llm_slot_not_configured",
            },
        )

    def _require_hooks_and_user(
        self,
        context: LLMCallContext,
    ) -> tuple[LLMUserRouteHooks, int]:
        hooks = self._get_hooks()
        if hooks is None or context.user_id is None:
            raise LLMConfigurationError(
                "尚未配置用户模型路由或缺少用户身份，请前往「设置 → 模型与密钥」完成配置。",
                details={"reason": "llm_slot_not_configured"},
            )
        return hooks, context.user_id

    async def _run_with_user_hooks[R: LLMResponse | StructuredLLMResponse](
        self,
        *,
        context: LLMCallContext,
        invoke: Callable[[LLMClient], Awaitable[R]],
    ) -> R:
        hooks, user_id = self._require_hooks_and_user(context)
        decision = await hooks.resolve_route(user_id=user_id, purpose=context.purpose)
        override = self._require_slot_override(decision)
        observed_responses: list[LLMResponse] = []
        try:
            override_client = await self._build_override_client(
                override=override,
                purpose=context.purpose,
                hooks=hooks,
                on_provider_response=observed_responses.append,
            )
            response = await invoke(override_client)
            recorded_usage = (
                self._accumulate_observed_usage(observed_responses)
                if observed_responses
                else response.usage
            )
            await self._safe_record_usage(
                hooks=hooks,
                context=context,
                usage=recorded_usage,
            )
            return response
        except Exception as exc:
            if observed_responses:
                accumulated_usage = self._accumulate_observed_usage(observed_responses)
                try:
                    await self._safe_record_usage(
                        hooks=hooks,
                        context=context,
                        usage=accumulated_usage,
                    )
                except Exception:
                    logger.debug("Failed to record usage on failed LLM invocation", exc_info=True)
            is_ssrf = self._is_ssrf_blocked(exc)
            if isinstance(exc, _RECORDABLE_SLOT_ERRORS) or is_ssrf:
                await hooks.record_slot_error(
                    user_id=user_id,
                    slot=decision.slot,
                    error=exc,
                    secret=override.api_key,
                )
            if is_ssrf:
                cause = getattr(exc, "__cause__", None)
                msg = str(cause) if getattr(cause, "code", None) == "SSRF_BLOCKED" else str(exc)
                raise LLMConfigurationError(msg) from exc
            raise

    async def complete(
        self,
        messages: Sequence[LLMMessage],
        *,
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> LLMResponse:
        return await self._run_with_user_hooks(
            context=context,
            invoke=lambda client: client.complete(messages, context=context, options=options),
        )

    async def complete_structured[T: BaseModel](
        self,
        messages: Sequence[LLMMessage],
        *,
        schema: type[T],
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> StructuredLLMResponse[T]:
        return await self._run_with_user_hooks(
            context=context,
            invoke=lambda client: client.complete_structured(
                messages,
                schema=schema,
                context=context,
                options=options,
            ),
        )

    def _policy_for(self, purpose: str) -> LLMPurposePolicy:
        return self._purpose_policies.get(purpose, self._default_policy)

    async def _build_override_client(
        self,
        *,
        override: LLMUserRouteOverride,
        purpose: str,
        hooks: LLMUserRouteHooks,
        on_provider_response: Callable[[LLMResponse], None] | None = None,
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
                provider_name=f"user_{override.provider_preset or 'vision'}",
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
                provider_name=f"user_{override.provider_preset or 'custom'}",
                follow_redirects=False,
            )
        return ResilientLLMClient(
            provider=provider,
            default_policy=effective_policy,
            purpose_policies={purpose: effective_policy},
            on_provider_response=on_provider_response,
        )

    @staticmethod
    def _accumulate_observed_usage(responses: Sequence[LLMResponse]) -> LLMUsage | None:
        accumulated: LLMUsage | None = None
        for item in responses:
            accumulated = merge_llm_usage(accumulated, item.usage)
        return accumulated

    @staticmethod
    async def _safe_record_usage(
        *,
        hooks: LLMUserRouteHooks,
        context: LLMCallContext,
        usage: LLMUsage | None,
    ) -> None:
        if context.user_id is None:
            return
        await hooks.record_usage(
            user_id=context.user_id,
            usage=usage,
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
    purpose_policies: Mapping[str, LLMPurposePolicy] | None = None,
    http_async_client: httpx.AsyncClient | None = None,
    user_hooks: LLMUserRouteHooks | None = None,
) -> LLMRuntime:
    default_policy = LLMPurposePolicy(
        model=_USER_SLOT_MODEL_PLACEHOLDER,
        timeout_seconds=30.0,
        max_retries=3,
        default_max_output_tokens=DEFAULT_CHARACTER_RUNTIME_MAX_OUTPUT_TOKENS,
        structured_repair_retries=1,
        thinking_mode=DEEPSEEK_THINKING_MODE,
    )
    screen_vision_policy = LLMPurposePolicy(
        model=_USER_SLOT_MODEL_PLACEHOLDER,
        timeout_seconds=25.0,
        max_retries=1,
        structured_repair_retries=1,
    )
    policies = {
        "character_runtime": default_policy,
        "memory_extraction": LLMPurposePolicy(
            model=_USER_SLOT_MODEL_PLACEHOLDER,
            timeout_seconds=20.0,
            max_retries=0,
            default_max_output_tokens=DEFAULT_BACKGROUND_MAX_OUTPUT_TOKENS,
            structured_repair_retries=1,
            thinking_mode="disabled",
        ),
        "history_conversation_summary": LLMPurposePolicy(
            model=_USER_SLOT_MODEL_PLACEHOLDER,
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
        async_client = http_async_client or httpx.AsyncClient(
            timeout=httpx.Timeout(None, connect=10.0),
            limits=httpx.Limits(
                max_connections=64,
                max_keepalive_connections=20,
                keepalive_expiry=60.0,
            ),
        )
        owns_async_client = http_async_client is None
        get_hooks = lambda: runtime_holder[0].get_user_hooks() if runtime_holder else None  # noqa: E731
        client: LLMClient = _UserHookRoutedLLMClient(
            http_client=async_client,
            use_injected_http_client=not owns_async_client,
            default_policy=default_policy,
            purpose_policies=policies,
            get_hooks=get_hooks,
        )

        async def close_resources() -> None:
            hooks = get_hooks()
            if hooks is not None:
                aclose_fn = getattr(hooks, "aclose", None)
                if callable(aclose_fn):
                    await aclose_fn()
            if owns_async_client:
                await async_client.aclose()

        return client, close_resources

    runtime = LLMRuntime(factory=create_client)
    runtime_holder.append(runtime)
    if user_hooks is not None:
        runtime.set_user_hooks(user_hooks)
    return runtime


__all__ = [
    "LLMRuntime",
    "LLMRuntimeState",
    "SCREEN_PROACTIVE_PURPOSE",
    "build_llm_runtime",
]
