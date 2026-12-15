from __future__ import annotations

import asyncio
import json
import random
from collections.abc import Awaitable, Callable, Mapping, Sequence

from pydantic import BaseModel, ValidationError

from app.llm_gateway.contracts import (
    LLMCallContext,
    LLMMessage,
    LLMOptions,
    LLMOutputMode,
    LLMProvider,
    LLMProviderRequest,
    LLMPurposePolicy,
    LLMResponse,
    StructuredLLMResponse,
)
from app.llm_gateway.errors import (
    LLMClientError,
    LLMEmptyResponseError,
    LLMIncompleteResponseError,
    LLMInvocationError,
    LLMJSONDecodeError,
    LLMRateLimitError,
    LLMResponseShapeError,
    LLMSchemaValidationError,
    LLMTimeoutError,
)


class ResilientLLMClient:
    def __init__(
        self,
        *,
        provider: LLMProvider,
        default_policy: LLMPurposePolicy,
        purpose_policies: Mapping[str, LLMPurposePolicy] | None = None,
        retry_backoff_seconds: float = 0.5,
        retry_jitter_ratio: float = 0.2,
        max_retry_delay_seconds: float = 30.0,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        if retry_backoff_seconds < 0:
            raise ValueError("retry_backoff_seconds must not be negative")
        if not 0 <= retry_jitter_ratio <= 1:
            raise ValueError("retry_jitter_ratio must be between 0 and 1")
        if max_retry_delay_seconds < 0:
            raise ValueError("max_retry_delay_seconds must not be negative")
        self._provider = provider
        self._default_policy = default_policy
        self._purpose_policies = dict(purpose_policies or {})
        self._retry_backoff_seconds = retry_backoff_seconds
        self._retry_jitter_ratio = retry_jitter_ratio
        self._max_retry_delay_seconds = max_retry_delay_seconds
        self._sleep = sleep

    async def complete(
        self,
        messages: Sequence[LLMMessage],
        *,
        context: LLMCallContext,
        options: LLMOptions | None = None,
    ) -> LLMResponse:
        policy = self._policy_for(context)
        request = self._build_request(
            messages,
            policy=policy,
            options=options,
            output_mode="text",
        )
        response = await self._execute(
            request,
            context=context,
            policy=policy,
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
        policy = self._policy_for(context)
        request = self._build_request(
            messages,
            policy=policy,
            options=options,
            output_mode="json_object",
        )
        response = await self._execute(
            request,
            context=context,
            policy=policy,
        )
        try:
            payload = json.loads(response.content)
        except json.JSONDecodeError as exc:
            error = LLMJSONDecodeError(
                "LLM structured response is not valid JSON",
                details={
                    "purpose": context.purpose,
                    "raw_content_preview": response.content[:500],
                },
            )
            raise error from exc
        try:
            parsed = schema.model_validate(payload)
        except ValidationError as exc:
            error = LLMSchemaValidationError(
                "LLM structured response does not match the requested schema",
                details={
                    "purpose": context.purpose,
                    "validation_errors": exc.errors(
                        include_url=False,
                        include_context=False,
                        include_input=False,
                    ),
                    "raw_content_preview": response.content[:500],
                },
            )
            raise error from exc
        return StructuredLLMResponse(
            parsed=parsed,
            raw_content=response.content,
            reasoning_content=response.reasoning_content,
            model=response.model,
            response_id=response.response_id,
            finish_reason=response.finish_reason,
            usage=response.usage,
            metadata=dict(response.metadata),
        )

    def _policy_for(self, context: LLMCallContext) -> LLMPurposePolicy:
        return self._purpose_policies.get(context.purpose, self._default_policy)

    @staticmethod
    def _build_request(
        messages: Sequence[LLMMessage],
        *,
        policy: LLMPurposePolicy,
        options: LLMOptions | None,
        output_mode: LLMOutputMode,
    ) -> LLMProviderRequest:
        normalized_messages = tuple(messages)
        if not normalized_messages:
            raise ValueError("at least one LLM message is required")
        effective_options = options or LLMOptions()
        return LLMProviderRequest(
            messages=normalized_messages,
            model=policy.model,
            output_mode=output_mode,
            temperature=effective_options.temperature,
            max_output_tokens=effective_options.max_output_tokens,
        )

    async def _execute(
        self,
        request: LLMProviderRequest,
        *,
        context: LLMCallContext,
        policy: LLMPurposePolicy,
    ) -> LLMResponse:
        max_attempts = 1 + policy.max_retries
        for attempt in range(1, max_attempts + 1):
            try:
                response = await asyncio.wait_for(
                    self._provider.complete(request),
                    timeout=policy.timeout_seconds,
                )
                self._validate_response(response)
                return response
            except asyncio.CancelledError:
                raise
            except TimeoutError as exc:
                error: LLMClientError = LLMTimeoutError(
                    "LLM provider request timed out",
                    details={
                        "purpose": context.purpose,
                        "attempt": attempt,
                        "timeout_seconds": policy.timeout_seconds,
                    },
                )
                error.__cause__ = exc
            except LLMClientError as exc:
                error = exc
            except Exception as exc:
                error = LLMInvocationError(
                    "LLM provider invocation failed",
                    details={
                        "purpose": context.purpose,
                        "attempt": attempt,
                        "error_type": type(exc).__name__,
                    },
                )
                error.__cause__ = exc

            if not error.retryable or attempt >= max_attempts:
                raise error
            await self._sleep(self._retry_delay(attempt, error))

        raise LLMInvocationError("LLM provider invocation failed")

    @staticmethod
    def _validate_response(response: LLMResponse) -> None:
        if not isinstance(response, LLMResponse):
            raise LLMResponseShapeError("LLM provider must return LLMResponse")
        if not isinstance(response.content, str):
            raise LLMResponseShapeError("LLM response content must be a string")
        finish_reason = (response.finish_reason or "").strip().lower()
        if finish_reason == "insufficient_system_resource":
            raise LLMIncompleteResponseError(
                "LLM provider could not complete the response",
                details={"finish_reason": response.finish_reason},
                retryable=True,
            )
        if finish_reason in {"length", "content_filter", "tool_calls", "function_call"}:
            raise LLMIncompleteResponseError(
                "LLM provider returned an incomplete response",
                details={"finish_reason": response.finish_reason},
            )
        if not response.content.strip():
            raise LLMEmptyResponseError("LLM provider returned an empty response")

    def _retry_delay(self, attempt: int, error: LLMClientError) -> float:
        delay = self._retry_backoff_seconds * (2 ** (attempt - 1))
        if self._retry_jitter_ratio:
            jitter = random.uniform(
                -self._retry_jitter_ratio,
                self._retry_jitter_ratio,
            )
            delay *= 1 + jitter
        if isinstance(error, LLMRateLimitError) and error.retry_after_seconds is not None:
            delay = max(delay, error.retry_after_seconds)
        return min(max(0.0, delay), self._max_retry_delay_seconds)
