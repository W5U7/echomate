from __future__ import annotations

import json
import re
from collections.abc import Mapping

import httpx

from app.llm_gateway.contracts import (
    JSONValue,
    LLMImagePart,
    LLMMessage,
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


_CHAT_COMPLETIONS_PATH = "/chat/completions"
_MAX_ERROR_PREVIEW_LENGTH = 500
_BEARER_TOKEN_PATTERN = re.compile(r"(?i)\bbearer\s+[^\s,;\"'}]+")


class OpenAICompatibleMultimodalProvider:
    """OpenAI-compatible multimodal Chat Completions provider (e.g. DashScope Qwen-VL)."""

    def __init__(
        self,
        *,
        api_key: str,
        http_client: httpx.AsyncClient,
        base_url: str,
        provider_name: str = "qwen_vl_http",
        api_key_env_name: str = "QWEN_VL_API_KEY",
    ) -> None:
        self._api_key = api_key.strip()
        self._http_client = http_client
        self._endpoint = _chat_completions_endpoint(base_url, provider_name=provider_name)
        self._provider_name = provider_name
        self._api_key_env_name = api_key_env_name

    async def complete(self, request: LLMProviderRequest) -> LLMResponse:
        if not self._api_key:
            raise LLMConfigurationError(f"{self._api_key_env_name} is required")
        if self._http_client.is_closed:
            raise LLMConfigurationError(f"{self._provider_name} HTTP client is closed")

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
                f"{self._provider_name} request timed out",
                details={"provider": self._provider_name},
            ) from exc
        except httpx.TransportError as exc:
            raise LLMTransportError(
                f"{self._provider_name} transport failed",
                details={
                    "provider": self._provider_name,
                    "error_type": type(exc).__name__,
                },
            ) from exc

        if not response.is_success:
            raise _http_error(
                response,
                api_key=self._api_key,
                provider_name=self._provider_name,
            )

        payload = _response_json(
            response,
            api_key=self._api_key,
            provider_name=self._provider_name,
        )
        return _normalize_response(
            payload,
            requested_model=request.model,
            provider_name=self._provider_name,
        )

    @staticmethod
    def _serialize_message(message: LLMMessage) -> dict[str, object]:
        if isinstance(message.content, str):
            return {"role": message.role, "content": message.content}
        parts: list[dict[str, object]] = []
        for part in message.content:
            if isinstance(part, LLMTextPart):
                parts.append({"type": "text", "text": part.text})
            elif isinstance(part, LLMImagePart):
                parts.append(
                    {
                        "type": "image_url",
                        "image_url": {"url": part.url, "detail": part.detail},
                    }
                )
        return {"role": message.role, "content": parts}

    def _request_payload(self, request: LLMProviderRequest) -> dict[str, object]:
        payload: dict[str, object] = {
            "model": request.model,
            "messages": [self._serialize_message(message) for message in request.messages],
            "stream": False,
        }
        if request.output_mode == "json_object":
            payload["response_format"] = {"type": "json_object"}
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.max_output_tokens is not None:
            payload["max_tokens"] = request.max_output_tokens
        return payload


def _chat_completions_endpoint(base_url: str, *, provider_name: str) -> str:
    normalized = base_url.strip().rstrip("/")
    if not normalized:
        raise LLMConfigurationError(f"{provider_name} base URL is required")
    try:
        parsed = httpx.URL(normalized)
    except httpx.InvalidURL as exc:
        raise LLMConfigurationError(f"{provider_name} base URL is invalid") from exc
    if parsed.scheme not in {"http", "https"} or not parsed.host:
        raise LLMConfigurationError(f"{provider_name} base URL must be an absolute HTTP URL")
    if parsed.query or parsed.fragment:
        raise LLMConfigurationError(f"{provider_name} base URL must not contain query or fragment")

    if normalized.endswith(_CHAT_COMPLETIONS_PATH):
        return normalized
    if normalized.endswith("/v1"):
        return f"{normalized}{_CHAT_COMPLETIONS_PATH}"
    return f"{normalized}/v1{_CHAT_COMPLETIONS_PATH}"


def _response_json(
    response: httpx.Response,
    *,
    api_key: str,
    provider_name: str,
) -> Mapping[str, object]:
    try:
        payload = response.json()
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise LLMResponseShapeError(
            f"{provider_name} response is not valid JSON",
            details={
                "provider": provider_name,
                "status_code": response.status_code,
                "response_body_preview": _safe_preview(response.text, secret=api_key),
            },
        ) from exc
    if not isinstance(payload, Mapping):
        raise LLMResponseShapeError(
            f"{provider_name} response must be a JSON object",
            details={
                "provider": provider_name,
                "status_code": response.status_code,
            },
        )
    return payload


def _normalize_response(
    payload: Mapping[str, object],
    *,
    requested_model: str,
    provider_name: str,
) -> LLMResponse:
    choices = payload.get("choices")
    if not isinstance(choices, list):
        raise LLMResponseShapeError(
            f"{provider_name} choices must be a list",
            details={"provider": provider_name, "field": "choices"},
        )
    if not choices:
        raise LLMEmptyResponseError(
            f"{provider_name} returned no completion choices",
            details={"provider": provider_name},
        )

    choice = choices[0]
    if not isinstance(choice, Mapping):
        raise LLMResponseShapeError(
            f"{provider_name} choices[0] must be an object",
            details={"provider": provider_name, "field": "choices[0]"},
        )
    message = choice.get("message")
    if not isinstance(message, Mapping):
        raise LLMResponseShapeError(
            f"{provider_name} choices[0].message must be an object",
            details={"provider": provider_name, "field": "choices[0].message"},
        )

    raw_content = message.get("content")
    if isinstance(raw_content, str):
        content = raw_content
    elif isinstance(raw_content, list):
        text_parts = [
            item["text"]
            for item in raw_content
            if isinstance(item, Mapping) and isinstance(item.get("text"), str)
        ]
        content = "\n".join(text_parts)
    else:
        raise LLMEmptyResponseError(
            f"{provider_name} returned empty message content",
            details={"provider": provider_name},
        )

    if not content.strip():
        raise LLMEmptyResponseError(
            f"{provider_name} returned empty message content",
            details={"provider": provider_name},
        )

    finish_reason_raw = choice.get("finish_reason")
    finish_reason = (
        finish_reason_raw if isinstance(finish_reason_raw, str) and finish_reason_raw else "stop"
    )
    model_raw = payload.get("model")
    model = model_raw if isinstance(model_raw, str) and model_raw else requested_model
    response_id_raw = payload.get("id")
    response_id = response_id_raw if isinstance(response_id_raw, str) and response_id_raw else None
    usage = _normalize_usage(payload.get("usage"))
    response_type_raw = payload.get("object")
    response_type = (
        response_type_raw
        if isinstance(response_type_raw, str) and response_type_raw
        else "chat.completion"
    )

    usage_metadata: dict[str, JSONValue] = {}
    if usage is not None:
        if usage.input_tokens is not None:
            usage_metadata["input_tokens"] = usage.input_tokens
        if usage.output_tokens is not None:
            usage_metadata["output_tokens"] = usage.output_tokens
        if usage.total_tokens is not None:
            usage_metadata["total_tokens"] = usage.total_tokens

    response_metadata: dict[str, JSONValue] = {
        "model_name": model,
        "finish_reason": finish_reason,
    }
    if response_id is not None:
        response_metadata["response_id"] = response_id
    if usage_metadata:
        response_metadata["usage_metadata"] = usage_metadata

    return LLMResponse(
        content=content,
        reasoning_content=None,
        model=model,
        response_id=response_id,
        finish_reason=finish_reason,
        usage=usage,
        metadata={
            "provider": provider_name,
            "response_type": response_type,
            "response_metadata": response_metadata,
            "additional_kwargs": {},
            "usage_metadata": usage_metadata,
        },
    )


def _normalize_usage(value: object) -> LLMUsage | None:
    if not isinstance(value, Mapping):
        return None
    input_tokens = _opt_int(value.get("prompt_tokens"))
    output_tokens = _opt_int(value.get("completion_tokens"))
    total_tokens = _opt_int(value.get("total_tokens"))
    if input_tokens is None and output_tokens is None and total_tokens is None:
        return None
    return LLMUsage(
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        total_tokens=total_tokens,
    )


def _opt_int(value: object) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
        return value
    return None


def _http_error(
    response: httpx.Response,
    *,
    api_key: str,
    provider_name: str,
) -> LLMClientError:
    status_code = response.status_code
    details: dict[str, object] = {
        "provider": provider_name,
        "status_code": status_code,
        "response_body_preview": _safe_preview(response.text, secret=api_key),
    }
    if status_code == 408:
        return LLMTimeoutError(f"{provider_name} request timed out", details=details)
    if status_code in {401, 403}:
        return LLMAuthenticationError(f"{provider_name} authentication failed", details=details)
    if status_code == 402:
        return LLMQuotaError(f"{provider_name} quota is exhausted", details=details)
    if status_code == 429:
        retry_after = _retry_after_seconds(response.headers.get("retry-after"))
        return LLMRateLimitError(retry_after_seconds=retry_after, details=details)
    if 500 <= status_code <= 599:
        return LLMTransportError(
            f"{provider_name} service is temporarily unavailable",
            details=details,
        )
    return LLMInvocationError(f"{provider_name} request was rejected", details=details)


def _retry_after_seconds(value: str | None) -> float | None:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed >= 0 else None


def _safe_preview(value: str, *, secret: str) -> str:
    sanitized = value.replace(secret, "[REDACTED]") if secret else value
    sanitized = _BEARER_TOKEN_PATTERN.sub("Bearer [REDACTED]", sanitized)
    return sanitized[:_MAX_ERROR_PREVIEW_LENGTH]


__all__ = ["OpenAICompatibleMultimodalProvider"]
