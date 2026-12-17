from __future__ import annotations

import json

import httpx
import pytest

from app.llm_gateway.contracts import (
    LLMMessage,
    LLMOutputMode,
    LLMProviderRequest,
)
from app.llm_gateway.errors import (
    LLMAuthenticationError,
    LLMConfigurationError,
    LLMEmptyResponseError,
    LLMInvocationError,
    LLMQuotaError,
    LLMRateLimitError,
    LLMResponseShapeError,
    LLMTimeoutError,
    LLMTransportError,
)
from app.llm_gateway.infrastructure.deepseek_http import DeepSeekHTTPProvider


API_KEY = "test-api-key-secret"


def _provider_request(
    *,
    output_mode: LLMOutputMode = "text",
    temperature: float | None = None,
    max_output_tokens: int | None = None,
) -> LLMProviderRequest:
    return LLMProviderRequest(
        messages=(
            LLMMessage(role="system", content="Follow the instructions."),
            LLMMessage(role="user", content="Hello"),
            LLMMessage(role="assistant", content="Ready"),
        ),
        model="deepseek-v4-flash",
        output_mode=output_mode,
        temperature=temperature,
        max_output_tokens=max_output_tokens,
    )


def _success_payload(
    *,
    content: object = "hello",
    reasoning_content: object = None,
    finish_reason: object = "stop",
    usage: object = None,
) -> dict[str, object]:
    return {
        "id": "response-1",
        "object": "chat.completion",
        "model": "deepseek-v4-flash",
        "choices": [
            {
                "index": 0,
                "finish_reason": finish_reason,
                "message": {
                    "role": "assistant",
                    "content": content,
                    "reasoning_content": reasoning_content,
                },
            }
        ],
        "usage": usage,
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("base_url", "expected_url"),
    (
        (
            "https://api.deepseek.com",
            "https://api.deepseek.com/v1/chat/completions",
        ),
        (
            "https://api.deepseek.com/v1/",
            "https://api.deepseek.com/v1/chat/completions",
        ),
        (
            "https://api.deepseek.com/v1/chat/completions",
            "https://api.deepseek.com/v1/chat/completions",
        ),
    ),
)
async def test_provider_normalizes_chat_completion_endpoint(
    base_url: str,
    expected_url: str,
) -> None:
    requested_urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested_urls.append(str(request.url))
        return httpx.Response(200, json=_success_payload())

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = DeepSeekHTTPProvider(
            api_key=API_KEY,
            base_url=base_url,
            http_client=client,
        )
        await provider.complete(_provider_request())

    assert requested_urls == [expected_url]


@pytest.mark.asyncio
async def test_provider_serializes_json_mode_and_generation_options() -> None:
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["headers"] = dict(request.headers)
        captured["body"] = json.loads(request.content)
        return httpx.Response(200, json=_success_payload(content='{"answer":"yes"}'))

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = DeepSeekHTTPProvider(
            api_key=API_KEY,
            http_client=client,
            thinking_mode="disabled",
        )
        response = await provider.complete(
            _provider_request(
                output_mode="json_object",
                temperature=0.2,
                max_output_tokens=512,
            )
        )

    headers = captured["headers"]
    body = captured["body"]
    assert isinstance(headers, dict)
    assert isinstance(body, dict)
    assert headers["authorization"] == f"Bearer {API_KEY}"
    assert body == {
        "model": "deepseek-v4-flash",
        "messages": [
            {"role": "system", "content": "Follow the instructions."},
            {"role": "user", "content": "Hello"},
            {"role": "assistant", "content": "Ready"},
        ],
        "stream": False,
        "response_format": {"type": "json_object"},
        "temperature": 0.2,
        "max_tokens": 512,
        "thinking": {"type": "disabled"},
    }
    assert API_KEY not in json.dumps(body)
    assert response.content == '{"answer":"yes"}'


@pytest.mark.asyncio
async def test_provider_omits_optional_request_fields_for_text_mode() -> None:
    captured_body: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured_body.update(json.loads(request.content))
        return httpx.Response(200, json=_success_payload())

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = DeepSeekHTTPProvider(api_key=API_KEY, http_client=client)
        await provider.complete(_provider_request())

    assert "response_format" not in captured_body
    assert "temperature" not in captured_body
    assert "max_tokens" not in captured_body
    assert "thinking" not in captured_body


@pytest.mark.asyncio
async def test_provider_normalizes_reasoning_usage_and_metadata() -> None:
    raw_payload = _success_payload(
        content="final answer",
        reasoning_content="internal reasoning",
        usage={
            "prompt_tokens": 11,
            "completion_tokens": 7,
            "total_tokens": 18,
        },
    )

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            content=f"\n\n{json.dumps(raw_payload)}",
            headers={"content-type": "application/json"},
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        response = await DeepSeekHTTPProvider(
            api_key=API_KEY,
            http_client=client,
        ).complete(_provider_request())

    assert response.content == "final answer"
    assert response.reasoning_content == "internal reasoning"
    assert response.model == "deepseek-v4-flash"
    assert response.response_id == "response-1"
    assert response.finish_reason == "stop"
    assert response.usage is not None
    assert response.usage.input_tokens == 11
    assert response.usage.output_tokens == 7
    assert response.usage.total_tokens == 18
    assert response.metadata == {
        "provider": "deepseek_http",
        "response_type": "chat.completion",
        "response_metadata": {
            "model_name": "deepseek-v4-flash",
            "finish_reason": "stop",
            "response_id": "response-1",
            "usage_metadata": {
                "input_tokens": 11,
                "output_tokens": 7,
                "total_tokens": 18,
            },
        },
        "additional_kwargs": {"reasoning_content": "internal reasoning"},
        "usage_metadata": {
            "input_tokens": 11,
            "output_tokens": 7,
            "total_tokens": 18,
        },
    }


@pytest.mark.asyncio
async def test_provider_normalizes_cache_and_reasoning_tokens() -> None:
    raw_payload = _success_payload(
        content='{"visible_text": "hi", "emotion": "calm"}',
        reasoning_content="think",
        usage={
            "prompt_tokens": 120,
            "completion_tokens": 45,
            "total_tokens": 165,
            "prompt_cache_hit_tokens": 96,
            "prompt_cache_miss_tokens": 24,
            "completion_tokens_details": {"reasoning_tokens": 30},
        },
    )

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=raw_payload)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        response = await DeepSeekHTTPProvider(
            api_key=API_KEY,
            http_client=client,
        ).complete(_provider_request(output_mode="json_object"))

    assert response.usage is not None
    assert response.usage.input_tokens == 120
    assert response.usage.output_tokens == 45
    assert response.usage.total_tokens == 165
    assert response.usage.reasoning_tokens == 30
    assert response.usage.prompt_cache_hit_tokens == 96
    assert response.usage.prompt_cache_miss_tokens == 24
    assert response.metadata["usage_metadata"] == {
        "input_tokens": 120,
        "output_tokens": 45,
        "total_tokens": 165,
        "reasoning_tokens": 30,
        "prompt_cache_hit_tokens": 96,
        "prompt_cache_miss_tokens": 24,
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status_code", "error_type", "retryable"),
    (
        (400, LLMInvocationError, False),
        (401, LLMAuthenticationError, False),
        (402, LLMQuotaError, False),
        (403, LLMAuthenticationError, False),
        (404, LLMInvocationError, False),
        (408, LLMTimeoutError, True),
        (422, LLMInvocationError, False),
        (429, LLMRateLimitError, True),
        (500, LLMTransportError, True),
        (502, LLMTransportError, True),
        (503, LLMTransportError, True),
    ),
)
async def test_provider_maps_http_errors_without_leaking_api_key(
    status_code: int,
    error_type: type[Exception],
    retryable: bool,
) -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(
            status_code,
            headers={
                "retry-after": "2.5",
                "x-request-id": f"provider-request-{API_KEY}",
            },
            json={
                "error": {
                    "type": "provider_error",
                    "code": "rejected",
                    "message": f"Authorization: Bearer {API_KEY}",
                }
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = DeepSeekHTTPProvider(api_key=API_KEY, http_client=client)
        with pytest.raises(error_type) as captured:
            await provider.complete(_provider_request())

    error = captured.value
    assert getattr(error, "retryable") is retryable
    assert API_KEY not in str(getattr(error, "details"))
    assert "Bearer [REDACTED]" in str(getattr(error, "details"))
    assert calls == 1
    if isinstance(error, LLMRateLimitError):
        assert error.retry_after_seconds == 2.5


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("transport_error", "expected_error"),
    (
        ("timeout", LLMTimeoutError),
        ("connect", LLMTransportError),
    ),
)
async def test_provider_maps_transport_errors_without_retrying(
    transport_error: str,
    expected_error: type[Exception],
) -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if transport_error == "timeout":
            raise httpx.ReadTimeout("timed out", request=request)
        raise httpx.ConnectError("connection failed", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = DeepSeekHTTPProvider(api_key=API_KEY, http_client=client)
        with pytest.raises(expected_error):
            await provider.complete(_provider_request())

    assert calls == 1


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("payload", "expected_error"),
    (
        ([], LLMResponseShapeError),
        ({"choices": "invalid"}, LLMResponseShapeError),
        ({"choices": []}, LLMEmptyResponseError),
        (
            _success_payload(content=None),
            LLMEmptyResponseError,
        ),
        (
            _success_payload(content={"text": "invalid"}),
            LLMResponseShapeError,
        ),
        (
            _success_payload(finish_reason=None),
            LLMResponseShapeError,
        ),
        (
            _success_payload(reasoning_content=7),
            LLMResponseShapeError,
        ),
        (
            _success_payload(
                usage={
                    "prompt_tokens": True,
                    "completion_tokens": 1,
                    "total_tokens": 2,
                }
            ),
            LLMResponseShapeError,
        ),
    ),
)
async def test_provider_rejects_empty_or_malformed_responses(
    payload: object,
    expected_error: type[Exception],
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=payload)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = DeepSeekHTTPProvider(api_key=API_KEY, http_client=client)
        with pytest.raises(expected_error):
            await provider.complete(_provider_request())


@pytest.mark.asyncio
async def test_provider_rejects_non_json_response_with_redacted_preview() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            text=f"upstream echoed Authorization: Bearer {API_KEY}",
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = DeepSeekHTTPProvider(api_key=API_KEY, http_client=client)
        with pytest.raises(LLMResponseShapeError) as captured:
            await provider.complete(_provider_request())

    assert API_KEY not in str(captured.value.details)
    assert "Bearer [REDACTED]" in str(captured.value.details)


@pytest.mark.asyncio
async def test_provider_rejects_closed_external_client() -> None:
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(200)))
    provider = DeepSeekHTTPProvider(api_key=API_KEY, http_client=client)
    await client.aclose()

    with pytest.raises(LLMConfigurationError, match="closed"):
        await provider.complete(_provider_request())


@pytest.mark.parametrize(
    ("api_key", "base_url", "thinking_mode"),
    (
        (" ", "https://api.deepseek.com/v1", None),
        (API_KEY, " ", None),
        (API_KEY, "api.deepseek.com/v1", None),
        (API_KEY, "https://api.deepseek.com/v1?token=secret", None),
        (API_KEY, "https://api.deepseek.com/v1", "sometimes"),
    ),
)
@pytest.mark.asyncio
async def test_provider_rejects_invalid_configuration(
    api_key: str,
    base_url: str,
    thinking_mode: object,
) -> None:
    client = httpx.AsyncClient()
    try:
        with pytest.raises(LLMConfigurationError):
            DeepSeekHTTPProvider(
                api_key=api_key,
                base_url=base_url,
                http_client=client,
                thinking_mode=thinking_mode,  # type: ignore[arg-type]
            )
    finally:
        await client.aclose()
