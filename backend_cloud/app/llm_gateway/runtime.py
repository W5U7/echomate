from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Mapping, Sequence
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
    StructuredLLMResponse,
)
from app.llm_gateway.errors import LLMConfigurationError, LLMRuntimeStateError
from app.llm_gateway.infrastructure.deepseek_http import (
    DeepSeekHTTPProvider,
    DeepSeekThinkingMode,
)
from app.llm_gateway.infrastructure.multimodal_http import (
    OpenAICompatibleMultimodalProvider,
)


type LLMRuntimeState = Literal["new", "started", "closed"]
type RuntimeFactory = Callable[[], Awaitable[tuple[LLMClient, Callable[[], Awaitable[None]]]]]

DEEPSEEK_THINKING_MODE: DeepSeekThinkingMode = "enabled"
SCREEN_PROACTIVE_PURPOSE = "screen_proactive_runtime"
DEFAULT_CHARACTER_RUNTIME_MAX_OUTPUT_TOKENS = 8192
DEFAULT_BACKGROUND_MAX_OUTPUT_TOKENS = 4096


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
        self._client = _RuntimeClient(self)

    @property
    def client(self) -> LLMClient:
        return self._client

    @property
    def state(self) -> LLMRuntimeState:
        return self._state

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

    async def create_client() -> tuple[LLMClient, Callable[[], Awaitable[None]]]:
        if not effective_api_key.strip():
            raise LLMConfigurationError("DEEPSEEK_API_KEY is required")
        return await _build_native_client(
            api_key=effective_api_key,
            base_url=effective_base_url,
            thinking_mode=effective_thinking_mode,
            vision_api_key=effective_vision_api_key,
            vision_base_url=effective_vision_base_url,
            default_policy=default_policy,
            purpose_policies=policies,
            http_async_client=http_async_client,
        )

    return LLMRuntime(factory=create_client)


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
        client: LLMClient = PurposeRoutedLLMClient(
            default_client=default_client,
            purpose_clients={SCREEN_PROACTIVE_PURPOSE: vision_client},
        )
    except BaseException:
        if owns_async_client:
            await async_client.aclose()
        raise

    async def close_resources() -> None:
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
