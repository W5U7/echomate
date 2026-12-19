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
    requests: list[LLMProviderRequest] = []
    captured: dict[str, object] = {}

    class FailingProvider:
        def __init__(self, **kwargs: object) -> None:
            captured.update(kwargs)

        async def complete(self, request: LLMProviderRequest) -> LLMResponse:
            requests.append(request)
            raise LLMTransportError("temporary")

    monkeypatch.setattr(runtime_module, "DeepSeekHTTPProvider", FailingProvider)
    external_async_client = httpx.AsyncClient()
    try:
        runtime = build_llm_runtime(
            api_key="test-key",
            model="deepseek-v4-flash",
            thinking_mode="disabled",
            http_async_client=external_async_client,
        )
        await runtime.startup()

        with pytest.raises(LLMTransportError):
            await runtime.client.complete(
                [LLMMessage(role="user", content="remember")],
                context=LLMCallContext(purpose="memory_extraction"),
            )
        await runtime.shutdown()

        assert len(requests) == 1
        assert requests[0].model == "deepseek-v4-flash"
        assert captured["http_client"] is external_async_client
        assert captured["thinking_mode"] == "disabled"
        assert external_async_client.is_closed is False
    finally:
        await external_async_client.aclose()


@pytest.mark.asyncio
async def test_builder_uses_native_provider_with_external_async_client() -> None:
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

    external_async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    try:
        runtime = build_llm_runtime(
            api_key="test-key",
            base_url="https://api.deepseek.com",
            model="native-model",
            thinking_mode="disabled",
            http_async_client=external_async_client,
        )
        await runtime.startup()
        response = await runtime.client.complete(
            [LLMMessage(role="user", content="hello")],
            context=LLMCallContext(purpose="character_runtime"),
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
            "thinking": {"type": "disabled"},
        }
        assert external_async_client.is_closed is False
    finally:
        await external_async_client.aclose()


@pytest.mark.asyncio
async def test_builder_uses_explicit_options_and_closes_owned_async_client(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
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

    monkeypatch.setattr(runtime_module.httpx, "AsyncClient", FakeAsyncClient)
    monkeypatch.setattr(runtime_module, "DeepSeekHTTPProvider", FakeNativeProvider)

    runtime = build_llm_runtime(
        api_key="test-key",
        base_url="https://native.example/v1",
        model="settings-model",
        thinking_mode="disabled",
    )
    await runtime.startup()
    await runtime.client.complete(
        [LLMMessage(role="user", content="hello")],
        context=LLMCallContext(purpose="character_runtime"),
    )
    await runtime.shutdown()

    provider_kwargs = created["provider_kwargs"]
    assert isinstance(provider_kwargs, dict)
    assert provider_kwargs["base_url"] == "https://native.example/v1"
    assert provider_kwargs["thinking_mode"] == "disabled"
    assert requests[0].model == "settings-model"
    assert created["async"].closed is True  # type: ignore[union-attr]


@pytest.mark.asyncio
async def test_builder_releases_owned_async_client_when_native_startup_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created: dict[str, object] = {}

    class FakeAsyncClient:
        def __init__(self, *, timeout: object, limits: object = None) -> None:
            self.closed = False
            self.timeout = timeout
            self.limits = limits
            created["async"] = self

        async def aclose(self) -> None:
            self.closed = True

    def failing_native_provider(**kwargs: object) -> object:
        raise RuntimeError("native initialization failed")

    monkeypatch.setattr(runtime_module.httpx, "AsyncClient", FakeAsyncClient)
    monkeypatch.setattr(runtime_module, "DeepSeekHTTPProvider", failing_native_provider)
    runtime = build_llm_runtime(api_key="test-key")

    with pytest.raises(RuntimeError, match="native initialization failed"):
        await runtime.startup()

    assert created["async"].closed is True  # type: ignore[union-attr]
    assert runtime.state == "closed"


@pytest.mark.asyncio
async def test_startup_failure_closes_runtime_permanently() -> None:
    runtime = build_llm_runtime(api_key="test-key", base_url="not-a-valid-url")

    with pytest.raises(LLMConfigurationError):
        await runtime.startup()

    assert runtime.state == "closed"
    with pytest.raises(LLMRuntimeStateError):
        await runtime.startup()


@pytest.mark.asyncio
async def test_pure_byok_runtime_starts_without_platform_deepseek_key() -> None:
    from app.llm_gateway.contracts import LLMUserRouteDecision, LLMUserRouteOverride

    captured_auth_headers: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_auth_headers.append(request.headers.get("Authorization", ""))
        return httpx.Response(
            200,
            json={
                "id": "byok-resp-1",
                "object": "chat.completion",
                "model": "gpt-4o-mini",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": "hello from byok"},
                    }
                ],
                "usage": {"prompt_tokens": 2, "completion_tokens": 3, "total_tokens": 5},
            },
        )

    class FakeByokHooks:
        def __init__(self, *, has_override: bool) -> None:
            self.has_override = has_override

        async def resolve_route(self, *, user_id: int, purpose: str) -> LLMUserRouteDecision:
            override = (
                LLMUserRouteOverride(
                    slot="text_primary",
                    provider_preset="openai_compat",
                    base_url="https://byok.example/v1",
                    model="gpt-4o-mini",
                    api_key="sk-" + "byokuserkey00000001",
                    compat_send_thinking=False,
                    compat_json_object=True,
                )
                if self.has_override
                else None
            )
            return LLMUserRouteDecision(
                slot="text_primary",
                fallback_to_platform_enabled=True,
                platform_default_available=False,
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
        hooks = FakeByokHooks(has_override=False)
        runtime = build_llm_runtime(
            api_key="",
            vision_api_key="",
            http_async_client=external_client,
            user_hooks=hooks,
        )
        await runtime.startup()
        assert runtime.state == "started"

        # Without a user BYOK key or platform key, request fails cleanly with LLMConfigurationError.
        with pytest.raises(LLMConfigurationError) as exc_info:
            await runtime.client.complete(
                [LLMMessage(role="user", content="hi")],
                context=LLMCallContext(purpose="character_runtime", user_id=7),
            )
        assert exc_info.value.details.get("reason") == "platform_llm_unavailable"

        # Without user hooks at all, calling default platform provider also raises at call time.
        with pytest.raises(LLMConfigurationError):
            await runtime.client.complete(
                [LLMMessage(role="user", content="hi")],
                context=LLMCallContext(purpose="character_runtime"),
            )

        # Once user configures BYOK, requests succeed even though DEEPSEEK_API_KEY is empty.
        hooks.has_override = True
        response = await runtime.client.complete(
            [LLMMessage(role="user", content="hi")],
            context=LLMCallContext(purpose="character_runtime", user_id=7),
        )
        assert response.content == "hello from byok"
        assert captured_auth_headers == ["Bearer " + "sk-" + "byokuserkey00000001"]

        await runtime.shutdown()
    finally:
        await external_client.aclose()



@pytest.mark.asyncio
async def test_builder_uses_settings_base_url_and_model_when_args_omitted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "id": "override-response-1",
                "object": "chat.completion",
                "model": "custom-deepseek-model",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": "ok"},
                    }
                ],
                "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
            },
        )

    monkeypatch.setattr(runtime_module.settings, "DEEPSEEK_BASE_URL", "https://llm.local.test/v1")
    monkeypatch.setattr(runtime_module.settings, "DEEPSEEK_CHAT_MODEL", "custom-deepseek-model")

    external_async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    try:
        runtime = build_llm_runtime(
            api_key="test-key",
            thinking_mode="disabled",
            http_async_client=external_async_client,
        )
        await runtime.startup()
        response = await runtime.client.complete(
            [LLMMessage(role="user", content="hello")],
            context=LLMCallContext(purpose="character_runtime"),
        )
        await runtime.shutdown()

        assert response.content == "ok"
        assert captured["url"] == "https://llm.local.test/v1/chat/completions"
        assert captured["body"]["model"] == "custom-deepseek-model"  # type: ignore[index]
    finally:
        await external_async_client.aclose()
