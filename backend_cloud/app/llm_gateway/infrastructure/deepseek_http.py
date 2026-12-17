from __future__ import annotations

import json
import re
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
    LLMAuthenticationError,
    LLMClientError,
    LLMConfigurationError,
    LLMEmptyResponseError,
    LLMInvocationError,
    LLMQuotaError,
    LLMRateLimitError,
    LLMResponseShapeError,
    LLMTimeoutError,
    LLMTransportError,
)


type DeepSeekThinkingMode = Literal["enabled", "disabled"]

_DEFAULT_BASE_URL = "https://api.deepseek.com/v1"
_CHAT_COMPLETIONS_PATH = "/chat/completions"
_MAX_ERROR_PREVIEW_LENGTH = 500
_BEARER_TOKEN_PATTERN = re.compile(r"(?i)\bbearer\s+[^\s,;\"'}]+")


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
        self._endpoint = _chat_completions_endpoint(base_url)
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
            raise _http_error(response, api_key=self._api_key)

        payload = _response_json(response, api_key=self._api_key)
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
        if self._thinking_mode is not None:
            payload["thinking"] = {"type": self._thinking_mode}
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


def _chat_completions_endpoint(base_url: str) -> str:
    normalized = base_url.strip().rstrip("/")
    if not normalized:
        raise LLMConfigurationError("DeepSeek base URL is required")
    try:
        parsed = httpx.URL(normalized)
    except httpx.InvalidURL as exc:
        raise LLMConfigurationError("DeepSeek base URL is invalid") from exc
    if parsed.scheme not in {"http", "https"} or not parsed.host:
        raise LLMConfigurationError("DeepSeek base URL must be an absolute HTTP URL")
    if parsed.query or parsed.fragment:
        raise LLMConfigurationError("DeepSeek base URL must not contain query or fragment")

    if normalized.endswith(_CHAT_COMPLETIONS_PATH):
        return normalized
    if normalized.endswith("/v1"):
        return f"{normalized}{_CHAT_COMPLETIONS_PATH}"
    return f"{normalized}/v1{_CHAT_COMPLETIONS_PATH}"


def _response_json(
    response: httpx.Response,
    *,
    api_key: str,
) -> Mapping[str, object]:
    try:
        payload = response.json()
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise LLMResponseShapeError(
            "DeepSeek response is not valid JSON",
            details={
                "provider": "deepseek_http",
                "status_code": response.status_code,
                "response_body_preview": _safe_preview(response.text, secret=api_key),
            },
        ) from exc
    if not isinstance(payload, Mapping):
        raise LLMResponseShapeError(
            "DeepSeek response must be a JSON object",
            details={
                "provider": "deepseek_http",
                "status_code": response.status_code,
            },
        )
    return payload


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


def _usage_metadata(usage: LLMUsage | None) -> dict[str, JSONValue]:
    if usage is None:
        return {}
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


def _http_error(
    response: httpx.Response,
    *,
    api_key: str,
) -> LLMClientError:
    status_code = response.status_code
    details = _provider_error_details(response, api_key=api_key)
    if status_code == 408:
        return LLMTimeoutError("DeepSeek request timed out", details=details)
    if status_code in {401, 403}:
        return LLMAuthenticationError("DeepSeek authentication failed", details=details)
    if status_code == 402:
        return LLMQuotaError("DeepSeek quota is exhausted", details=details)
    if status_code == 429:
        return LLMRateLimitError(
            retry_after_seconds=_retry_after_seconds(response.headers.get("retry-after")),
            details=details,
        )
    if 500 <= status_code <= 599:
        return LLMTransportError(
            "DeepSeek service is temporarily unavailable",
            details=details,
        )
    return LLMInvocationError("DeepSeek request was rejected", details=details)


def _provider_error_details(
    response: httpx.Response,
    *,
    api_key: str,
) -> dict[str, object]:
    details: dict[str, object] = {
        "provider": "deepseek_http",
        "status_code": response.status_code,
    }
    request_id = response.headers.get("x-request-id")
    if request_id:
        details["request_id"] = _safe_preview(request_id, secret=api_key)[:128]

    try:
        payload = response.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        preview = _safe_preview(response.text, secret=api_key)
        if preview:
            details["provider_error_preview"] = preview
        return details

    if not isinstance(payload, Mapping):
        return details
    error = payload.get("error")
    if not isinstance(error, Mapping):
        return details
    for source_key, target_key in (
        ("code", "provider_error_code"),
        ("type", "provider_error_type"),
    ):
        value = error.get(source_key)
        if isinstance(value, str) and value:
            details[target_key] = _safe_preview(value, secret=api_key)
    message = error.get("message")
    if isinstance(message, str) and message:
        details["provider_error_message"] = _safe_preview(message, secret=api_key)
    return details


def _retry_after_seconds(value: str | None) -> float | None:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed >= 0 else None


def _safe_preview(value: str, *, secret: str) -> str:
    sanitized = value.replace(secret, "[REDACTED]")
    sanitized = _BEARER_TOKEN_PATTERN.sub("Bearer [REDACTED]", sanitized)
    return sanitized[:_MAX_ERROR_PREVIEW_LENGTH]


__all__ = ["DeepSeekHTTPProvider", "DeepSeekThinkingMode"]
