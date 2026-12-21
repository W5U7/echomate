from __future__ import annotations

import json

import httpx
import pytest

from app.llm_gateway.contracts import (
    LLMCallContext,
    LLMImagePart,
    LLMMessage,
    LLMProviderRequest,
    LLMTextPart,
    LLMUserRouteDecision,
    LLMUserRouteOverride,
)
from app.llm_gateway.errors import (
    LLMAuthenticationError,
    LLMConfigurationError,
    LLMInvocationError,
)
from app.llm_gateway.infrastructure.deepseek_http import DeepSeekHTTPProvider
from app.llm_gateway.runtime import SCREEN_PROACTIVE_PURPOSE, build_llm_runtime


class _StaticUserHooks:
    def __init__(
        self,
        *,
        text_override: LLMUserRouteOverride | None = None,
        vision_override: LLMUserRouteOverride | None = None,
    ) -> None:
        self._text_override = text_override
        self._vision_override = vision_override
        self.usage_records: list[dict[str, object]] = []

    async def resolve_route(self, *, user_id: int, purpose: str) -> LLMUserRouteDecision:
        _ = user_id
        if purpose == SCREEN_PROACTIVE_PURPOSE:
            return LLMUserRouteDecision(slot="vision_observation", override=self._vision_override)
        return LLMUserRouteDecision(slot="text_primary", override=self._text_override)

    async def validate_override_url(self, base_url: str) -> str:
        return base_url.rstrip("/")

    async def record_usage(self, **kwargs: object) -> None:
        self.usage_records.append(kwargs)

    async def record_slot_error(self, **kwargs: object) -> None:
        return None


def _text_override(
    *,
    api_key: str = "sk-deepseek-secret",
    base_url: str = "https://api.deepseek.com/v1",
    model: str = "deepseek-chat",
    compat_send_thinking: bool = True,
) -> LLMUserRouteOverride:
    return LLMUserRouteOverride(
        slot="text_primary",
        provider_preset="deepseek",
        base_url=base_url,
        model=model,
        api_key=api_key,
        compat_send_thinking=compat_send_thinking,
        compat_json_object=True,
    )


def _vision_override(
    *,
    api_key: str = "sk-qwen-vl-secret",
    base_url: str = "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: str = "qwen3-vl-flash",
) -> LLMUserRouteOverride:
    return LLMUserRouteOverride(
        slot="vision_observation",
        provider_preset="dashscope",
        base_url=base_url,
        model=model,
        api_key=api_key,
        compat_send_thinking=False,
        compat_json_object=True,
    )


def _completion_response(content: str, *, model: str) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "id": "resp-1",
            "object": "chat.completion",
            "model": model,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": content},
                    "finish_reason": "stop",
                }
            ],
            "usage": {
                "prompt_tokens": 120,
                "completion_tokens": 24,
                "total_tokens": 144,
            },
        },
    )


@pytest.mark.asyncio
async def test_purpose_routed_runtime_routes_text_to_deepseek_and_vision_to_dashscope() -> None:
    captured: list[tuple[str, dict[str, object], str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        captured.append((str(request.url), body, request.headers.get("authorization", "")))
        if "dashscope" in str(request.url):
            return _completion_response('{"action":"silent"}', model="qwen3-vl-flash")
        return _completion_response("普通文本回复", model="deepseek-chat")

    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    runtime = build_llm_runtime(
        http_async_client=async_client,
        user_hooks=_StaticUserHooks(
            text_override=_text_override(),
            vision_override=_vision_override(),
        ),
    )
    await runtime.startup()
    try:
        text_resp = await runtime.client.complete(
            [LLMMessage(role="user", content="你好")],
            context=LLMCallContext(purpose="character_runtime", user_id=1),
        )
        vision_resp = await runtime.client.complete(
            [
                LLMMessage(
                    role="user",
                    content=(
                        LLMTextPart(text="观察这两张图"),
                        LLMImagePart(
                            url="data:image/webp;base64,UklGRh4AAABXRUJQVlA4",
                            detail="high",
                        ),
                    ),
                )
            ],
            context=LLMCallContext(purpose=SCREEN_PROACTIVE_PURPOSE, user_id=1),
        )
    finally:
        await runtime.shutdown()
        await async_client.aclose()

    assert text_resp.content == "普通文本回复"
    assert vision_resp.content == '{"action":"silent"}'
    assert len(captured) == 2

    text_url, text_body, text_auth = captured[0]
    assert text_url == "https://api.deepseek.com/v1/chat/completions"
    assert text_body["model"] == "deepseek-chat"
    assert text_auth == "Bearer sk-deepseek-secret"

    vision_url, vision_body, vision_auth = captured[1]
    assert vision_url == "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
    assert vision_body["model"] == "qwen3-vl-flash"
    assert vision_auth == "Bearer sk-qwen-vl-secret"
    vision_content = vision_body["messages"][0]["content"]  # type: ignore[index]
    assert vision_content == [
        {"type": "text", "text": "观察这两张图"},
        {
            "type": "image_url",
            "image_url": {
                "url": "data:image/webp;base64,UklGRh4AAABXRUJQVlA4",
                "detail": "high",
            },
        },
    ]


@pytest.mark.asyncio
async def test_missing_qwen_vl_key_is_validated_lazily_without_breaking_text_startup() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return _completion_response("text ok", model="deepseek-chat")

    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    runtime = build_llm_runtime(
        http_async_client=async_client,
        user_hooks=_StaticUserHooks(
            text_override=_text_override(api_key="sk-deepseek-only"),
            vision_override=None,
        ),
    )
    await runtime.startup()
    try:
        # 文本链路正常可用，不因缺少视觉槽位而中断启动
        text_resp = await runtime.client.complete(
            [LLMMessage(role="user", content="ping")],
            context=LLMCallContext(purpose="character_runtime", user_id=1),
        )
        assert text_resp.content == "text ok"

        # 只有真正调用视觉 purpose 时才懒校验视觉槽位配置
        with pytest.raises(LLMConfigurationError) as exc_info:
            await runtime.client.complete(
                [LLMMessage(role="user", content=(LLMTextPart(text="看图"),))],
                context=LLMCallContext(purpose=SCREEN_PROACTIVE_PURPOSE, user_id=1),
            )
        assert exc_info.value.details.get("slot") == "vision_observation"
    finally:
        await runtime.shutdown()
        await async_client.aclose()


@pytest.mark.asyncio
async def test_multimodal_provider_redacts_api_key_on_http_error() -> None:
    secret = "sk-dashscope-super-secret-999"

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            401,
            json={"error": {"message": f"Invalid token {secret} in Bearer {secret}"}},
        )

    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    runtime = build_llm_runtime(
        http_async_client=async_client,
        user_hooks=_StaticUserHooks(
            text_override=_text_override(api_key="sk-deepseek"),
            vision_override=_vision_override(api_key=secret),
        ),
    )
    await runtime.startup()
    try:
        with pytest.raises(LLMAuthenticationError) as exc_info:
            await runtime.client.complete(
                [LLMMessage(role="user", content=(LLMTextPart(text="看图"),))],
                context=LLMCallContext(purpose=SCREEN_PROACTIVE_PURPOSE, user_id=1),
            )
    finally:
        await runtime.shutdown()
        await async_client.aclose()

    details_str = json.dumps(exc_info.value.details, ensure_ascii=False)
    assert secret not in details_str
    assert "[REDACTED]" in details_str


@pytest.mark.asyncio
async def test_deepseek_provider_rejects_image_parts_explicitly() -> None:
    async_client = httpx.AsyncClient(transport=httpx.MockTransport(lambda _: _completion_response("ok", model="deepseek")))
    provider = DeepSeekHTTPProvider(
        api_key="sk-deepseek",
        http_client=async_client,
    )
    try:
        with pytest.raises(LLMInvocationError, match="image content parts"):
            await provider.complete(
                LLMProviderRequest(
                    model="deepseek-chat",
                    messages=(
                        LLMMessage(
                            role="user",
                            content=(
                                LLMImagePart(
                                    url="data:image/webp;base64,AAAA",
                                    detail="low",
                                ),
                            ),
                        ),
                    ),
                    output_mode="text",
                )
            )
    finally:
        await async_client.aclose()


@pytest.mark.asyncio
async def test_multimodal_provider_does_not_retry_content_filter_empty_and_preserves_cache_usage() -> None:
    from app.llm_gateway.errors import LLMIncompleteResponseError

    call_count = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            return httpx.Response(
                200,
                json={
                    "id": "vl-cf",
                    "object": "chat.completion",
                    "model": "qwen3-vl-flash",
                    "choices": [
                        {
                            "index": 0,
                            "message": {"role": "assistant", "content": ""},
                            "finish_reason": "content_filter",
                        }
                    ],
                    "usage": {
                        "prompt_tokens": 200,
                        "completion_tokens": 0,
                        "total_tokens": 200,
                        "prompt_tokens_details": {"cached_tokens": 120},
                    },
                },
            )
        return httpx.Response(
            200,
            json={
                "id": "vl-ok",
                "object": "chat.completion",
                "model": "qwen3-vl-flash",
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": "画面清晰"},
                        "finish_reason": "stop",
                    }
                ],
                "usage": {
                    "prompt_tokens": 300,
                    "completion_tokens": 15,
                    "total_tokens": 315,
                    "prompt_tokens_details": {"cached_tokens": 180},
                },
            },
        )

    hooks = _StaticUserHooks(
        text_override=_text_override(api_key="sk-deepseek"),
        vision_override=_vision_override(api_key="sk-qwen"),
    )
    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    runtime = build_llm_runtime(http_async_client=async_client, user_hooks=hooks)
    await runtime.startup()
    try:
        with pytest.raises(LLMIncompleteResponseError) as exc_info:
            await runtime.client.complete(
                [LLMMessage(role="user", content=(LLMTextPart(text="看图"),))],
                context=LLMCallContext(purpose=SCREEN_PROACTIVE_PURPOSE, user_id=1),
            )
        assert exc_info.value.retryable is False
        assert call_count == 1
        assert len(hooks.usage_records) == 1
        cf_usage = hooks.usage_records[0]["usage"]
        assert cf_usage.prompt_cache_hit_tokens == 120  # type: ignore[union-attr]
        assert cf_usage.total_tokens == 200  # type: ignore[union-attr]

        ok_res = await runtime.client.complete(
            [LLMMessage(role="user", content=(LLMTextPart(text="再看一次"),))],
            context=LLMCallContext(purpose=SCREEN_PROACTIVE_PURPOSE, user_id=1),
        )
        assert ok_res.usage is not None
        assert ok_res.usage.prompt_cache_hit_tokens == 180
        assert ok_res.metadata["usage_metadata"]["prompt_cache_hit_tokens"] == 180  # type: ignore[index]
        assert len(hooks.usage_records) == 2
        assert hooks.usage_records[1]["usage"].prompt_cache_hit_tokens == 180  # type: ignore[union-attr]
    finally:
        await runtime.shutdown()
        await async_client.aclose()


@pytest.mark.asyncio
async def test_multimodal_provider_treats_null_content_with_content_filter_as_incomplete_not_retryable() -> None:
    from app.llm_gateway.errors import LLMIncompleteResponseError

    call_count = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        return httpx.Response(
            200,
            json={
                "id": "vl-null-cf",
                "object": "chat.completion",
                "model": "qwen3-vl-flash",
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": None},
                        "finish_reason": "content_filter",
                    }
                ],
            },
        )

    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    runtime = build_llm_runtime(
        http_async_client=async_client,
        user_hooks=_StaticUserHooks(
            text_override=_text_override(api_key="sk-deepseek"),
            vision_override=_vision_override(api_key="sk-qwen"),
        ),
    )
    await runtime.startup()
    try:
        with pytest.raises(LLMIncompleteResponseError) as exc_info:
            await runtime.client.complete(
                [LLMMessage(role="user", content=(LLMTextPart(text="看图"),))],
                context=LLMCallContext(purpose=SCREEN_PROACTIVE_PURPOSE, user_id=1),
            )
        assert exc_info.value.retryable is False
        assert call_count == 1
    finally:
        await runtime.shutdown()
        await async_client.aclose()


@pytest.mark.asyncio
async def test_deepseek_thinking_mode_is_disabled_for_background_purposes_and_vision_repairs_json() -> None:
    from pydantic import BaseModel

    class _MiniVisionSchema(BaseModel):
        action: str

    captured_bodies: list[tuple[str, dict[str, object]]] = []
    vision_attempt = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal vision_attempt
        body = json.loads(request.content.decode("utf-8"))
        captured_bodies.append((str(request.url), body))
        if "dashscope" in str(request.url):
            vision_attempt += 1
            if vision_attempt == 1:
                return _completion_response("not-json-at-all", model="qwen3-vl-flash")
            return _completion_response('{"action":"silent"}', model="qwen3-vl-flash")
        return _completion_response("ok", model="deepseek-chat")

    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    runtime = build_llm_runtime(
        http_async_client=async_client,
        user_hooks=_StaticUserHooks(
            text_override=_text_override(api_key="sk-deepseek"),
            vision_override=_vision_override(api_key="sk-qwen"),
        ),
    )
    await runtime.startup()
    try:
        for purpose in ("character_runtime", "memory_extraction", "history_conversation_summary"):
            await runtime.client.complete(
                [LLMMessage(role="user", content="ping")],
                context=LLMCallContext(purpose=purpose, user_id=1),
            )
        repaired = await runtime.client.complete_structured(
            [
                LLMMessage(
                    role="user",
                    content=(
                        LLMTextPart(text="分析画面"),
                        LLMImagePart(url="data:image/webp;base64,UklGRh4AAABXRUJQVlA4", detail="high"),
                    ),
                )
            ],
            schema=_MiniVisionSchema,
            context=LLMCallContext(purpose=SCREEN_PROACTIVE_PURPOSE, user_id=1),
        )
    finally:
        await runtime.shutdown()
        await async_client.aclose()

    assert captured_bodies[0][1]["thinking"] == {"type": "enabled"}
    assert captured_bodies[1][1]["thinking"] == {"type": "disabled"}
    assert captured_bodies[2][1]["thinking"] == {"type": "disabled"}
    assert repaired.parsed.action == "silent"
    assert vision_attempt == 2
