from __future__ import annotations

from collections.abc import Mapping
from typing import Literal

import httpx

from app.llm_gateway.contracts import (
    JSONValue,
    LLMImagePart,
    LLMMessageContent,
    LLMProviderRequest,
    LLMResponse,
    LLMTextPart,
    LLMUsage,
)
from app.llm_gateway.errors import (
    LLMClientError,
    LLMConfigurationError,
    LLMEmptyResponseError,
    LLMInvocationError,
    LLMResponseShapeError,
    LLMTimeoutError,
    LLMTransportError,
)
from app.llm_gateway.infrastructure._openai_compat_http import (
    chat_completions_endpoint,
    http_error,
    response_json,
    usage_metadata as _usage_metadata,
)


type DeepSeekThinkingMode = Literal["enabled", "disabled"]

_DEFAULT_BASE_URL = "https://api.deepseek.com/v1"


class DeepSeekHTTPProvider:
    """Native DeepSeek Chat Completion adapter without transport retries."""

    def __init__(
        self,
        *,
        api_key: str,
        http_client: httpx.AsyncClient,
        base_url: str = _DEFAULT_BASE_URL,
        thinking_mode: DeepSeekThinkingMode | None = None,
    ) -> None:
        effective_api_key = api_key.strip()
        if not effective_api_key:
            raise LLMConfigurationError("DEEPSEEK_API_KEY is required")
        if thinking_mode not in {None, "enabled", "disabled"}:
            raise LLMConfigurationError("DeepSeek thinking mode is invalid")

        self._api_key = effective_api_key
        self._http_client = http_client
        self._endpoint = chat_completions_endpoint(base_url, label="DeepSeek")
        self._thinking_mode = thinking_mode

    async def complete(self, request: LLMProviderRequest) -> LLMResponse:
        if self._http_client.is_closed:
            raise LLMConfigurationError("DeepSeek HTTP client is closed")

        try:
            response = await self._http_client.post(
                self._endpoint,
                headers={
                    "Authorization": f"Bearer {self._api_key}",
                    "Accept": "application/json",
                    "Content-Type": "application/json",
                },
                json=self._request_payload(request),
            )
        except LLMClientError:
            raise
        except (httpx.TimeoutException, TimeoutError) as exc:
            raise LLMTimeoutError(
                "DeepSeek request timed out",
                details={"provider": "deepseek_http"},
            ) from exc
        except httpx.TransportError as exc:
            raise LLMTransportError(
                "DeepSeek transport failed",
                details={
                    "provider": "deepseek_http",
                    "error_type": type(exc).__name__,
                },
            ) from exc

        if not response.is_success:
            raise http_error(
                response,
                api_key=self._api_key,
                provider_name="deepseek_http",
                label="DeepSeek",
                parse_structured_error=True,
            )

        payload = response_json(
            response,
            api_key=self._api_key,
            provider_name="deepseek_http",
            label="DeepSeek",
        )
        return _normalize_response(payload, requested_model=request.model)

    def _request_payload(self, request: LLMProviderRequest) -> dict[str, object]:
        payload: dict[str, object] = {
            "model": request.model,
            "messages": [
                {"role": message.role, "content": _serialize_text_content(message.content)}
                for message in request.messages
            ],
            "stream": False,
        }
        if request.output_mode == "json_object":
            payload["response_format"] = {"type": "json_object"}
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.max_output_tokens is not None:
            payload["max_tokens"] = request.max_output_tokens
        request_thinking_mode = getattr(request, "thinking_mode", None)
        effective_thinking_mode = (
            request_thinking_mode if request_thinking_mode is not None else self._thinking_mode
        )
        if effective_thinking_mode is not None:
            payload["thinking"] = {"type": effective_thinking_mode}
        return payload


def _serialize_text_content(content: LLMMessageContent) -> str:
    if isinstance(content, str):
        return content
    parts: list[str] = []
    for part in content:
        if isinstance(part, LLMTextPart):
            parts.append(part.text)
        elif isinstance(part, LLMImagePart):
            raise LLMInvocationError(
                "DeepSeek text provider does not accept image content parts",
                details={"provider": "deepseek_http"},
            )
    return "\n".join(parts)


def _normalize_response(
    payload: Mapping[str, object],
    *,
    requested_model: str,
) -> LLMResponse:
    choices = payload.get("choices")
    if not isinstance(choices, list):
        raise _shape_error("DeepSeek choices must be a list", field="choices")
    if not choices:
        raise LLMEmptyResponseError(
            "DeepSeek returned no completion choices",
            details={"provider": "deepseek_http"},
        )

    choice = _mapping_field(choices[0], field="choices[0]")
    message = _mapping_field(choice.get("message"), field="choices[0].message")
    content = message.get("content")
    if content is None:
        raise LLMEmptyResponseError(
            "DeepSeek returned empty message content",
            details={"provider": "deepseek_http"},
        )
    if not isinstance(content, str):
        raise _shape_error(
            "DeepSeek message content must be a string",
            field="choices[0].message.content",
        )

    reasoning_content = _optional_string(
        message.get("reasoning_content"),
        field="choices[0].message.reasoning_content",
    )
    finish_reason = _required_string(
        choice.get("finish_reason"),
        field="choices[0].finish_reason",
    )
    model = _optional_string(payload.get("model"), field="model") or requested_model
    response_id = _optional_string(payload.get("id"), field="id")
    usage = _normalize_usage(payload.get("usage"))
    response_type = _optional_string(payload.get("object"), field="object") or "chat.completion"

    response_metadata: dict[str, JSONValue] = {
        "model_name": model,
        "finish_reason": finish_reason,
    }
    if response_id is not None:
        response_metadata["response_id"] = response_id

    additional_kwargs: dict[str, JSONValue] = {}
    if reasoning_content is not None:
        additional_kwargs["reasoning_content"] = reasoning_content

    usage_metadata = _usage_metadata(usage)
    if usage_metadata:
        response_metadata["usage_metadata"] = usage_metadata

    return LLMResponse(
        content=content,
        reasoning_content=reasoning_content,
        model=model,
        response_id=response_id,
        finish_reason=finish_reason,
        usage=usage,
        metadata={
            "provider": "deepseek_http",
            "response_type": response_type,
            "response_metadata": response_metadata,
            "additional_kwargs": additional_kwargs,
            "usage_metadata": usage_metadata,
        },
    )


def _normalize_usage(value: object) -> LLMUsage | None:
    if value is None:
        return None
    usage = _mapping_field(value, field="usage")
    input_tokens = _optional_token_count(usage.get("prompt_tokens"), field="usage.prompt_tokens")
    output_tokens = _optional_token_count(
        usage.get("completion_tokens"),
        field="usage.completion_tokens",
    )
    total_tokens = _optional_token_count(usage.get("total_tokens"), field="usage.total_tokens")

    completion_details_raw = usage.get("completion_tokens_details")
    reasoning_tokens: int | None = None
    if completion_details_raw is not None:
        completion_details = _mapping_field(
            completion_details_raw,
            field="usage.completion_tokens_details",
        )
        reasoning_tokens = _optional_token_count(
            completion_details.get("reasoning_tokens"),
            field="usage.completion_tokens_details.reasoning_tokens",
        )
    if reasoning_tokens is None:
        reasoning_tokens = _optional_token_count(
            usage.get("reasoning_tokens"),
            field="usage.reasoning_tokens",
        )

    prompt_cache_hit_tokens = _optional_token_count(
        usage.get("prompt_cache_hit_tokens"),
        field="usage.prompt_cache_hit_tokens",
    )
    if prompt_cache_hit_tokens is None:
        prompt_details_raw = usage.get("prompt_tokens_details")
        if prompt_details_raw is not None:
            prompt_details = _mapping_field(
                prompt_details_raw,
                field="usage.prompt_tokens_details",
            )
            prompt_cache_hit_tokens = _optional_token_count(
                prompt_details.get("cached_tokens"),
                field="usage.prompt_tokens_details.cached_tokens",
            )
    prompt_cache_miss_tokens = _optional_token_count(
        usage.get("prompt_cache_miss_tokens"),
        field="usage.prompt_cache_miss_tokens",
    )

    if (
        input_tokens is None
        and output_tokens is None
        and total_tokens is None
        and reasoning_tokens is None
        and prompt_cache_hit_tokens is None
        and prompt_cache_miss_tokens is None
    ):
        return None
    return LLMUsage(
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        total_tokens=total_tokens,
        reasoning_tokens=reasoning_tokens,
        prompt_cache_hit_tokens=prompt_cache_hit_tokens,
        prompt_cache_miss_tokens=prompt_cache_miss_tokens,
    )


def _mapping_field(value: object, *, field: str) -> Mapping[str, object]:
    if not isinstance(value, Mapping):
        raise _shape_error(f"DeepSeek {field} must be an object", field=field)
    return value


def _required_string(value: object, *, field: str) -> str:
    if not isinstance(value, str) or not value:
        raise _shape_error(f"DeepSeek {field} must be a non-empty string", field=field)
    return value


def _optional_string(value: object, *, field: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise _shape_error(f"DeepSeek {field} must be a string", field=field)
    return value or None


def _optional_token_count(value: object, *, field: str) -> int | None:
    if value is None:
        return None
    if not isinstance(value, int) or isinstance(value, bool) or value < 0:
        raise _shape_error(f"DeepSeek {field} must be a non-negative integer", field=field)
    return value


def _shape_error(message: str, *, field: str) -> LLMResponseShapeError:
    return LLMResponseShapeError(
        message,
        details={
            "provider": "deepseek_http",
            "field": field,
        },
    )


__all__ = ["DeepSeekHTTPProvider", "DeepSeekThinkingMode"]
