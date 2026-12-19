from __future__ import annotations

import asyncio
import json
from collections.abc import Sequence

import httpx
import pytest
from pydantic import BaseModel

from app.llm_gateway import runtime as runtime_module
from app.llm_gateway.contracts import (
    LLMCallContext,
    LLMMessage,
    LLMOptions,
    LLMProviderRequest,
    LLMResponse,
    StructuredLLMResponse,
)
from app.llm_gateway.errors import (
    LLMConfigurationError,
    LLMRuntimeStateError,
    LLMTransportError,
)
from app.llm_gateway.runtime import LLMRuntime, build_llm_runtime


class FakeClient:
    async def complete(
        self,
        messages: Sequence[LLMMessage],
        *,
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> LLMResponse:
        return LLMResponse(content="ok")

    async def complete_structured[T: BaseModel](
        self,
        messages: Sequence[LLMMessage],
        *,
        schema: type[T],
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> StructuredLLMResponse[T]:
        raise NotImplementedError


@pytest.mark.asyncio
async def test_runtime_lifecycle_is_idempotent_and_closed_is_terminal() -> None:
    factory_calls = 0
    close_calls = 0

    async def close_resources() -> None:
        nonlocal close_calls
        close_calls += 1

    async def factory() -> tuple[FakeClient, object]:
        nonlocal factory_calls
        factory_calls += 1
        return FakeClient(), close_resources

    runtime = LLMRuntime(factory=factory)  # type: ignore[arg-type]
    with pytest.raises(LLMRuntimeStateError):
        await runtime.client.complete(
            [LLMMessage(role="user", content="hello")],
            context=LLMCallContext(purpose="test"),
        )

    await runtime.startup()
    await runtime.startup()
    response = await runtime.client.complete(
        [LLMMessage(role="user", content="hello")],
        context=LLMCallContext(purpose="test"),
    )
    await runtime.shutdown()
    await runtime.shutdown()

    assert response.content == "ok"
    assert runtime.state == "closed"
    assert factory_calls == 1
    assert close_calls == 1
    with pytest.raises(LLMRuntimeStateError):
        await runtime.startup()
    with pytest.raises(LLMRuntimeStateError):
        await runtime.client.complete(
            [LLMMessage(role="user", content="hello")],
            context=LLMCallContext(purpose="test"),
        )


@pytest.mark.asyncio
async def test_shutdown_waits_for_in_flight_call_before_closing_resources() -> None:
    call_started = asyncio.Event()
    release_call = asyncio.Event()
    resources_closed = asyncio.Event()

    class BlockingClient(FakeClient):
        async def complete(
            self,
            messages: Sequence[LLMMessage],
            *,
            context: LLMCallContext,
            options: LLMOptions | None = None,
        ) -> LLMResponse:
            call_started.set()
            await release_call.wait()
            return LLMResponse(content="done")

    async def close_resources() -> None:
        resources_closed.set()

    async def factory() -> tuple[BlockingClient, object]:
        return BlockingClient(), close_resources

    runtime = LLMRuntime(factory=factory)  # type: ignore[arg-type]
    await runtime.startup()
    call_task = asyncio.create_task(
        runtime.client.complete(
            [LLMMessage(role="user", content="hello")],
            context=LLMCallContext(purpose="test"),
        )
    )
    await call_started.wait()
    shutdown_task = asyncio.create_task(runtime.shutdown())
    await asyncio.sleep(0)

    assert shutdown_task.done() is False
    assert resources_closed.is_set() is False
    with pytest.raises(LLMRuntimeStateError):
        await runtime.client.complete(
            [LLMMessage(role="user", content="new call")],
            context=LLMCallContext(purpose="test"),
        )

    release_call.set()
    assert (await call_task).content == "done"
    await shutdown_task
    assert resources_closed.is_set() is True


@pytest.mark.asyncio
async def test_concurrent_shutdown_calls_wait_for_the_same_resource_close() -> None:
    close_started = asyncio.Event()
    release_close = asyncio.Event()
    close_calls = 0

    async def close_resources() -> None:
        nonlocal close_calls
        close_calls += 1
        close_started.set()
        await release_close.wait()

    async def factory() -> tuple[FakeClient, object]:
        return FakeClient(), close_resources

    runtime = LLMRuntime(factory=factory)  # type: ignore[arg-type]
    await runtime.startup()
    first_shutdown = asyncio.create_task(runtime.shutdown())
    await close_started.wait()
    second_shutdown = asyncio.create_task(runtime.shutdown())
    await asyncio.sleep(0)

    assert first_shutdown.done() is False
    assert second_shutdown.done() is False

    release_close.set()
    await asyncio.gather(first_shutdown, second_shutdown)
    assert close_calls == 1


@pytest.mark.asyncio
async def test_builder_keeps_external_async_client_open_and_applies_memory_policy(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.llm_gateway.contracts import LLMUserRouteDecision, LLMUserRouteOverride

    requests: list[LLMProviderRequest] = []
    captured: dict[str, object] = {}

    class FailingProvider:
        def __init__(self, **kwargs: object) -> None:
            captured.update(kwargs)

        async def complete(self, request: LLMProviderRequest) -> LLMResponse:
            requests.append(request)
            raise LLMTransportError("temporary")

    class StaticHooks:
        async def resolve_route(self, *, user_id: int, purpose: str) -> LLMUserRouteDecision:
            _ = user_id, purpose
            return LLMUserRouteDecision(
                slot="text_primary",
                override=LLMUserRouteOverride(
                    slot="text_primary",
                    provider_preset="deepseek",
                    base_url="https://api.deepseek.com/v1",
                    model="deepseek-v4-flash",
                    api_key="test-key",
                    compat_send_thinking=True,
                    compat_json_object=True,
                ),
            )

        async def validate_override_url(self, base_url: str) -> str:
            return base_url.rstrip("/")

        async def record_usage(self, **kwargs: object) -> None:
            return None

        async def record_slot_error(self, **kwargs: object) -> None:
            return None

    monkeypatch.setattr(runtime_module, "DeepSeekHTTPProvider", FailingProvider)
    external_async_client = httpx.AsyncClient()
    try:
        runtime = build_llm_runtime(
            http_async_client=external_async_client,
            user_hooks=StaticHooks(),
        )
        await runtime.startup()

        with pytest.raises(LLMTransportError):
            await runtime.client.complete(
                [LLMMessage(role="user", content="remember")],
                context=LLMCallContext(purpose="memory_extraction", user_id=1),
            )
        await runtime.shutdown()

        assert len(requests) == 1
        assert requests[0].model == "deepseek-v4-flash"
        assert requests[0].thinking_mode == "disabled"
        assert captured["http_client"] is external_async_client
        assert external_async_client.is_closed is False
    finally:
        await external_async_client.aclose()


@pytest.mark.asyncio
async def test_builder_uses_native_provider_with_external_async_client() -> None:
    from app.llm_gateway.contracts import LLMUserRouteDecision, LLMUserRouteOverride

    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "id": "native-response-1",
                "object": "chat.completion",
                "model": "native-model",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {
                            "role": "assistant",
                            "content": "native response",
                            "reasoning_content": "reasoning",
                        },
                    }
                ],
                "usage": {
                    "prompt_tokens": 3,
                    "completion_tokens": 2,
                    "total_tokens": 5,
                },
            },
        )

    class StaticHooks:
        async def resolve_route(self, *, user_id: int, purpose: str) -> LLMUserRouteDecision:
            _ = user_id, purpose
            return LLMUserRouteDecision(
                slot="text_primary",
                override=LLMUserRouteOverride(
                    slot="text_primary",
                    provider_preset="deepseek",
                    base_url="https://api.deepseek.com",
                    model="native-model",
                    api_key="test-key",
                    compat_send_thinking=False,
                    compat_json_object=True,
                ),
            )

        async def validate_override_url(self, base_url: str) -> str:
            return base_url.rstrip("/")

        async def record_usage(self, **kwargs: object) -> None:
            return None

        async def record_slot_error(self, **kwargs: object) -> None:
            return None

    external_async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    try:
        runtime = build_llm_runtime(
            http_async_client=external_async_client,
            user_hooks=StaticHooks(),
        )
        await runtime.startup()
        response = await runtime.client.complete(
            [LLMMessage(role="user", content="hello")],
            context=LLMCallContext(purpose="character_runtime", user_id=1),
        )
        await runtime.shutdown()

        assert response.content == "native response"
        assert response.reasoning_content == "reasoning"
        assert captured["url"] == "https://api.deepseek.com/v1/chat/completions"
        assert captured["body"] == {
            "model": "native-model",
            "messages": [{"role": "user", "content": "hello"}],
            "stream": False,
            "max_tokens": 8192,
        }
        assert external_async_client.is_closed is False
    finally:
        await external_async_client.aclose()


@pytest.mark.asyncio
async def test_builder_uses_explicit_options_and_closes_owned_async_client(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.llm_gateway.contracts import LLMUserRouteDecision, LLMUserRouteOverride

    created: dict[str, object] = {}
    requests: list[LLMProviderRequest] = []

    class FakeAsyncClient:
        def __init__(self, *, timeout: object, limits: object = None) -> None:
            self.closed = False
            self.timeout = timeout
            self.limits = limits
            created["async"] = self

        async def aclose(self) -> None:
            self.closed = True

    class FakeNativeProvider:
        def __init__(self, **kwargs: object) -> None:
            created["provider_kwargs"] = kwargs

        async def complete(self, request: LLMProviderRequest) -> LLMResponse:
            requests.append(request)
            return LLMResponse(content="ok")

    class StaticHooks:
        async def resolve_route(self, *, user_id: int, purpose: str) -> LLMUserRouteDecision:
            _ = user_id, purpose
            return LLMUserRouteDecision(
                slot="text_primary",
                override=LLMUserRouteOverride(
                    slot="text_primary",
                    provider_preset="deepseek",
                    base_url="https://native.example/v1",
                    model="settings-model",
                    api_key="test-key",
                    compat_send_thinking=False,
                    compat_json_object=True,
                ),
            )

        async def validate_override_url(self, base_url: str) -> str:
            return base_url.rstrip("/")

        async def record_usage(self, **kwargs: object) -> None:
            return None

        async def record_slot_error(self, **kwargs: object) -> None:
            return None

    monkeypatch.setattr(runtime_module.httpx, "AsyncClient", FakeAsyncClient)
    monkeypatch.setattr(runtime_module, "DeepSeekHTTPProvider", FakeNativeProvider)

    runtime = build_llm_runtime(user_hooks=StaticHooks())
    await runtime.startup()
    await runtime.client.complete(
        [LLMMessage(role="user", content="hello")],
        context=LLMCallContext(purpose="character_runtime", user_id=1),
    )
    await runtime.shutdown()

    provider_kwargs = created["provider_kwargs"]
    assert isinstance(provider_kwargs, dict)
    assert provider_kwargs["base_url"] == "https://native.example/v1"
    assert requests[0].model == "settings-model"
    assert created["async"].closed is True  # type: ignore[union-attr]


@pytest.mark.asyncio
async def test_startup_failure_closes_runtime_permanently() -> None:
    async def failing_factory() -> tuple[object, object]:
        raise LLMConfigurationError("bad runtime configuration")

    runtime = LLMRuntime(factory=failing_factory)  # type: ignore[arg-type]

    with pytest.raises(LLMConfigurationError):
        await runtime.startup()

    assert runtime.state == "closed"
    with pytest.raises(LLMRuntimeStateError):
        await runtime.startup()


@pytest.mark.asyncio
async def test_user_configured_runtime_starts_without_server_keys_and_requires_slot_config() -> None:
    from app.llm_gateway.contracts import LLMUserRouteDecision, LLMUserRouteOverride

    captured_auth_headers: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_auth_headers.append(request.headers.get("Authorization", ""))
        return httpx.Response(
            200,
            json={
                "id": "user-resp-1",
                "object": "chat.completion",
                "model": "gpt-4o-mini",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": "hello from user slot"},
                    }
                ],
                "usage": {"prompt_tokens": 2, "completion_tokens": 3, "total_tokens": 5},
            },
        )

    class FakeUserHooks:
        def __init__(self, *, has_override: bool) -> None:
            self.has_override = has_override

        async def resolve_route(self, *, user_id: int, purpose: str) -> LLMUserRouteDecision:
            override = (
                LLMUserRouteOverride(
                    slot="text_primary",
                    provider_preset="openai_compat",
                    base_url="https://user-llm.example/v1",
                    model="gpt-4o-mini",
                    api_key="sk-" + "userkey000000000001",
                    compat_send_thinking=False,
                    compat_json_object=True,
                )
                if self.has_override
                else None
            )
            return LLMUserRouteDecision(
                slot="text_primary",
                override=override,
            )

        async def validate_override_url(self, base_url: str) -> str:
            return base_url

        async def record_usage(self, **kwargs: object) -> None:
            return None

        async def record_slot_error(self, **kwargs: object) -> None:
            return None

    external_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    try:
        hooks = FakeUserHooks(has_override=False)
        runtime = build_llm_runtime(
            http_async_client=external_client,
            user_hooks=hooks,
        )
        await runtime.startup()
        assert runtime.state == "started"

        # Without a user-configured key, request fails cleanly with LLMConfigurationError.
        with pytest.raises(LLMConfigurationError) as exc_info:
            await runtime.client.complete(
                [LLMMessage(role="user", content="hi")],
                context=LLMCallContext(purpose="character_runtime", user_id=7),
            )
        assert exc_info.value.details.get("reason") == "llm_slot_not_configured"

        # Without user hooks at all, calling direct provider with empty key also raises at call time.
        with pytest.raises(LLMConfigurationError):
            await runtime.client.complete(
                [LLMMessage(role="user", content="hi")],
                context=LLMCallContext(purpose="character_runtime"),
            )

        # Once user configures a slot, requests succeed via their key.
        hooks.has_override = True
        response = await runtime.client.complete(
            [LLMMessage(role="user", content="hi")],
            context=LLMCallContext(purpose="character_runtime", user_id=7),
        )
        assert response.content == "hello from user slot"
        assert captured_auth_headers == ["Bearer " + "sk-" + "userkey000000000001"]

        await runtime.shutdown()
    finally:
        await external_client.aclose()
