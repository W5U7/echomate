from __future__ import annotations

import asyncio
import json
import logging
import random
from collections.abc import Awaitable, Callable, Mapping, Sequence

from pydantic import BaseModel, ValidationError

from app.llm_gateway.application._json_repair import parse_json_object_with_repair
from app.llm_gateway.contracts import (
    LLMCallContext,
    LLMMessage,
    LLMOptions,
    LLMOutputMode,
    LLMProvider,
    LLMProviderRequest,
    LLMPurposePolicy,
    LLMResponse,
    LLMTextPart,
    LLMUsage,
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


logger = logging.getLogger(__name__)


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
        base_messages = tuple(messages)
        attempt_messages: Sequence[LLMMessage] = base_messages
        max_repair_retries = policy.structured_repair_retries
        accumulated_usage: LLMUsage | None = None

        for repair_attempt in range(max_repair_retries + 1):
            request = self._build_request(
                attempt_messages,
                policy=policy,
                options=options,
                output_mode="json_object",
            )
            response = await self._execute(
                request,
                context=context,
                policy=policy,
            )
            accumulated_usage = _merge_usage(accumulated_usage, response.usage)

            error: LLMClientError | None = None
            repaired = False
            parsed: T | None = None
            try:
                payload, repaired = parse_json_object_with_repair(response.content)
            except json.JSONDecodeError as exc:
                error = LLMJSONDecodeError(
                    "LLM structured response is not valid JSON",
                    details={
                        "purpose": context.purpose,
                        "raw_content_preview": response.content[:500],
                    },
                )
                error.__cause__ = exc
            else:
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
                    error.__cause__ = exc

            if error is None and parsed is not None:
                metadata = dict(response.metadata)
                if repaired:
                    metadata["json_repaired"] = True
                if repair_attempt > 0:
                    metadata["structured_repair_attempts"] = repair_attempt
                    if accumulated_usage is not None:
                        merged_usage_meta = _usage_to_metadata(accumulated_usage)
                        if merged_usage_meta:
                            metadata["usage_metadata"] = merged_usage_meta
                            existing_resp_meta = metadata.get("response_metadata")
                            if isinstance(existing_resp_meta, dict):
                                metadata["response_metadata"] = {
                                    **existing_resp_meta,
                                    "usage_metadata": merged_usage_meta,
                                }
                return StructuredLLMResponse(
                    parsed=parsed,
                    raw_content=response.content,
                    reasoning_content=response.reasoning_content,
                    model=response.model,
                    response_id=response.response_id,
                    finish_reason=response.finish_reason,
                    usage=accumulated_usage if repair_attempt > 0 else response.usage,
                    metadata=metadata,
                )

            assert error is not None
            if repair_attempt >= max_repair_retries:
                raise error

            logger.warning(
                "Structured LLM output failed validation; retrying with corrective prompt "
                "purpose=%s repair_attempt=%s error_code=%s",
                context.purpose,
                repair_attempt + 1,
                error.code,
            )
            attempt_messages = _with_structured_repair_feedback(
                base_messages,
                error=error,
                raw_content=response.content,
            )

        raise LLMInvocationError("LLM structured completion failed")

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
        effective_max_output_tokens = (
            effective_options.max_output_tokens
            if effective_options.max_output_tokens is not None
            else policy.default_max_output_tokens
        )
        return LLMProviderRequest(
            messages=normalized_messages,
            model=policy.model,
            output_mode=output_mode,
            temperature=effective_options.temperature,
            max_output_tokens=effective_max_output_tokens,
            thinking_mode=policy.thinking_mode,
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
            details: dict[str, object] = {}
            if response.content:
                details["whitespace_only_length"] = len(response.content)
                if response.finish_reason:
                    details["finish_reason"] = response.finish_reason
                logger.warning(
                    "LLM provider returned whitespace-only content length=%s finish_reason=%s",
                    len(response.content),
                    response.finish_reason,
                )
            raise LLMEmptyResponseError(
                "LLM provider returned an empty response",
                details=details or None,
            )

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


def _with_structured_repair_feedback(
    messages: tuple[LLMMessage, ...],
    *,
    error: LLMClientError,
    raw_content: str,
) -> tuple[LLMMessage, ...]:
    """Append concise JSON/Schema repair instructions without adding an unreasoned assistant turn."""
    error_summary = _format_structured_error_summary(error)
    snippet = " ".join(raw_content.split())[:240]
    feedback = (
        "[格式修正要求]\n"
        f"上一次回复未通过结构化校验（{error_summary}）。\n"
        f"原始输出片段：{snippet}\n"
        "请修复上述问题，只输出严格符合要求的单个 JSON 对象，不要附加 Markdown 代码块或任何解释。"
    )
    if messages and messages[-1].role == "user":
        last_content = messages[-1].content
        if isinstance(last_content, tuple):
            updated_last = LLMMessage(
                role="user",
                content=(*last_content, LLMTextPart(text=feedback)),
            )
        else:
            updated_last = LLMMessage(
                role="user",
                content=f"{last_content}\n\n{feedback}",
            )
        return (*messages[:-1], updated_last)
    return (*messages, LLMMessage(role="user", content=feedback))


def _merge_usage(left: LLMUsage | None, right: LLMUsage | None) -> LLMUsage | None:
    if left is None:
        return right
    if right is None:
        return left

    def _sum_opt(a: int | None, b: int | None) -> int | None:
        if a is None and b is None:
            return None
        return (a or 0) + (b or 0)

    return LLMUsage(
        input_tokens=_sum_opt(left.input_tokens, right.input_tokens),
        output_tokens=_sum_opt(left.output_tokens, right.output_tokens),
        total_tokens=_sum_opt(left.total_tokens, right.total_tokens),
        reasoning_tokens=_sum_opt(left.reasoning_tokens, right.reasoning_tokens),
        prompt_cache_hit_tokens=_sum_opt(left.prompt_cache_hit_tokens, right.prompt_cache_hit_tokens),
        prompt_cache_miss_tokens=_sum_opt(
            left.prompt_cache_miss_tokens, right.prompt_cache_miss_tokens
        ),
    )


def _usage_to_metadata(usage: LLMUsage) -> dict[str, int]:
    return {
        key: value
        for key, value in (
            ("input_tokens", usage.input_tokens),
            ("output_tokens", usage.output_tokens),
            ("total_tokens", usage.total_tokens),
            ("reasoning_tokens", usage.reasoning_tokens),
            ("prompt_cache_hit_tokens", usage.prompt_cache_hit_tokens),
            ("prompt_cache_miss_tokens", usage.prompt_cache_miss_tokens),
        )
        if value is not None
    }


def _format_structured_error_summary(error: LLMClientError) -> str:
    if isinstance(error, LLMSchemaValidationError):
        raw_errors = error.details.get("validation_errors") if isinstance(error.details, dict) else None
        if isinstance(raw_errors, list) and raw_errors:
            parts: list[str] = []
            for item in raw_errors[:3]:
                if not isinstance(item, dict):
                    continue
                loc = ".".join(str(segment) for segment in item.get("loc", ()))
                msg = str(item.get("msg", "invalid"))
                parts.append(f"{loc}: {msg}" if loc else msg)
            if parts:
                return "; ".join(parts)
    return error.message
