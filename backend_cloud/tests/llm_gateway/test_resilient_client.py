from __future__ import annotations

import asyncio
from collections.abc import Sequence

import pytest
from pydantic import BaseModel

from app.llm_gateway.application.resilient_client import ResilientLLMClient
from app.llm_gateway.contracts import (
    LLMCallContext,
    LLMMessage,
    LLMOptions,
    LLMProviderRequest,
    LLMPurposePolicy,
    LLMResponse,
    LLMUsage,
)
from app.llm_gateway.errors import (
    LLMEmptyResponseError,
    LLMIncompleteResponseError,
    LLMInvocationError,
    LLMJSONDecodeError,
    LLMSchemaValidationError,
    LLMTimeoutError,
    LLMTransportError,
)


class AnswerPayload(BaseModel):
    answer: str


class FakeProvider:
    def __init__(self, results: Sequence[LLMResponse | BaseException]) -> None:
        self._results = list(results)
        self.requests: list[LLMProviderRequest] = []

    async def complete(self, request: LLMProviderRequest) -> LLMResponse:
        self.requests.append(request)
        result = self._results.pop(0)
        if isinstance(result, BaseException):
            raise result
        return result


def _policy(*, model: str = "default-model", max_retries: int = 0) -> LLMPurposePolicy:
    return LLMPurposePolicy(
        model=model,
        timeout_seconds=0.2,
        max_retries=max_retries,
    )


@pytest.mark.asyncio
async def test_complete_routes_by_purpose() -> None:
    response = LLMResponse(content="ok", model="memory-model")
    provider = FakeProvider([response])

    client = ResilientLLMClient(
        provider=provider,
        default_policy=_policy(),
        purpose_policies={
            "memory_extraction": _policy(model="memory-model"),
        },
    )
    result = await client.complete(
        [LLMMessage(role="user", content="remember this")],
        context=LLMCallContext(
            purpose="memory_extraction",
        ),
        options=LLMOptions(temperature=0.2, max_output_tokens=128),
    )

    assert result is response
    assert provider.requests == [
        LLMProviderRequest(
            messages=(LLMMessage(role="user", content="remember this"),),
            model="memory-model",
            output_mode="text",
            temperature=0.2,
            max_output_tokens=128,
        )
    ]


@pytest.mark.asyncio
async def test_max_retries_three_means_four_total_provider_attempts() -> None:
    provider = FakeProvider(
        [LLMTransportError("temporary failure") for _ in range(4)]
    )
    sleep_delays: list[float] = []

    async def record_sleep(delay: float) -> None:
        sleep_delays.append(delay)

    client = ResilientLLMClient(
        provider=provider,
        default_policy=_policy(max_retries=3),
        retry_backoff_seconds=0,
        retry_jitter_ratio=0,
        sleep=record_sleep,
    )

    with pytest.raises(LLMTransportError):
        await client.complete(
            [LLMMessage(role="user", content="hello")],
            context=LLMCallContext(purpose="character_runtime"),
        )

    assert len(provider.requests) == 4
    assert sleep_delays == [0, 0, 0]


@pytest.mark.asyncio
async def test_non_retryable_error_fails_after_first_attempt() -> None:
    provider = FakeProvider([LLMInvocationError("bad request")])
    client = ResilientLLMClient(
        provider=provider,
        default_policy=_policy(max_retries=3),
    )

    with pytest.raises(LLMInvocationError):
        await client.complete(
            [LLMMessage(role="user", content="hello")],
            context=LLMCallContext(purpose="character_runtime"),
        )

    assert len(provider.requests) == 1


@pytest.mark.asyncio
async def test_empty_response_is_retried() -> None:
    provider = FakeProvider(
        [
            LLMResponse(content="  "),
            LLMResponse(content="available"),
        ]
    )
    client = ResilientLLMClient(
        provider=provider,
        default_policy=_policy(max_retries=1),
        retry_backoff_seconds=0,
        retry_jitter_ratio=0,
    )

    response = await client.complete(
        [LLMMessage(role="user", content="hello")],
        context=LLMCallContext(purpose="character_runtime"),
    )

    assert response.content == "available"
    assert len(provider.requests) == 2


@pytest.mark.asyncio
async def test_timeout_is_normalized_and_does_not_exceed_policy_budget() -> None:
    calls = 0

    class SlowProvider:
        async def complete(self, request: LLMProviderRequest) -> LLMResponse:
            nonlocal calls
            calls += 1
            await asyncio.sleep(1)
            return LLMResponse(content="late")

    client = ResilientLLMClient(
        provider=SlowProvider(),
        default_policy=LLMPurposePolicy(
            model="model",
            timeout_seconds=0.01,
            max_retries=1,
        ),
        retry_backoff_seconds=0,
        retry_jitter_ratio=0,
    )

    with pytest.raises(LLMTimeoutError) as captured:
        await client.complete(
            [LLMMessage(role="user", content="hello")],
            context=LLMCallContext(purpose="character_runtime"),
        )

    assert calls == 2
    assert captured.value.details == {
        "purpose": "character_runtime",
        "attempt": 2,
        "timeout_seconds": 0.01,
    }


@pytest.mark.asyncio
async def test_structured_response_uses_json_mode_and_local_schema_validation() -> None:
    usage = LLMUsage(input_tokens=3, output_tokens=2, total_tokens=5)
    provider = FakeProvider(
        [
            LLMResponse(
                content='{"answer": "yes"}',
                reasoning_content="internal",
                model="model",
                response_id="response-1",
                finish_reason="stop",
                usage=usage,
                metadata={"provider": "deepseek"},
            )
        ]
    )
    client = ResilientLLMClient(
        provider=provider,
        default_policy=_policy(),
    )

    result = await client.complete_structured(
        [LLMMessage(role="system", content="Return JSON")],
        schema=AnswerPayload,
        context=LLMCallContext(purpose="memory_extraction"),
    )

    assert result.parsed == AnswerPayload(answer="yes")
    assert result.raw_content == '{"answer": "yes"}'
    assert result.reasoning_content == "internal"
    assert result.response_id == "response-1"
    assert result.usage is usage
    assert provider.requests[0].output_mode == "json_object"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("content", "expected_error"),
    (
        ("not-json", LLMJSONDecodeError),
        ('{"wrong": "field"}', LLMSchemaValidationError),
    ),
)
async def test_structured_parse_failures_are_not_retried(
    content: str,
    expected_error: type[Exception],
) -> None:
    provider = FakeProvider([LLMResponse(content=content)])
    client = ResilientLLMClient(
        provider=provider,
        default_policy=_policy(max_retries=3),
    )

    with pytest.raises(expected_error):
        await client.complete_structured(
            [LLMMessage(role="system", content="Return JSON")],
            schema=AnswerPayload,
            context=LLMCallContext(purpose="memory_extraction"),
        )

    assert len(provider.requests) == 1


@pytest.mark.asyncio
async def test_incomplete_finish_reason_controls_retryability() -> None:
    provider = FakeProvider(
        [
            LLMResponse(
                content="partial",
                finish_reason="insufficient_system_resource",
            ),
            LLMResponse(content="complete", finish_reason="stop"),
        ]
    )
    client = ResilientLLMClient(
        provider=provider,
        default_policy=_policy(max_retries=1),
        retry_backoff_seconds=0,
        retry_jitter_ratio=0,
    )

    response = await client.complete(
        [LLMMessage(role="user", content="hello")],
        context=LLMCallContext(purpose="character_runtime"),
    )

    assert response.content == "complete"
    assert len(provider.requests) == 2

    no_retry_provider = FakeProvider(
        [LLMResponse(content="partial", finish_reason="length")]
    )
    no_retry_client = ResilientLLMClient(
        provider=no_retry_provider,
        default_policy=_policy(max_retries=3),
    )
    with pytest.raises(LLMIncompleteResponseError):
        await no_retry_client.complete(
            [LLMMessage(role="user", content="hello")],
            context=LLMCallContext(purpose="character_runtime"),
        )
    assert len(no_retry_provider.requests) == 1


@pytest.mark.asyncio
async def test_cancellation_propagates_without_retry() -> None:
    started = asyncio.Event()
    calls = 0

    class BlockingProvider:
        async def complete(self, request: LLMProviderRequest) -> LLMResponse:
            nonlocal calls
            calls += 1
            started.set()
            await asyncio.Event().wait()
            return LLMResponse(content="unreachable")

    client = ResilientLLMClient(
        provider=BlockingProvider(),
        default_policy=_policy(max_retries=3),
    )
    task = asyncio.create_task(
        client.complete(
            [LLMMessage(role="user", content="hello")],
            context=LLMCallContext(purpose="character_runtime"),
        )
    )
    await started.wait()
    task.cancel()

    with pytest.raises(asyncio.CancelledError):
        await task
    assert calls == 1


def test_contract_validation_rejects_invalid_retry_budget_and_empty_message() -> None:
    with pytest.raises(ValueError, match="between 0 and 3"):
        _policy(max_retries=4)
    with pytest.raises(ValueError, match="must not be empty"):
        LLMMessage(role="user", content=" ")
