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
)
from app.llm_gateway.errors import (
    LLMConfigurationError,
    LLMEmptyResponseError,
    LLMInvocationError,
    LLMResponseShapeError,
)
from app.llm_gateway.infrastructure._openai_compat_http import (
    chat_completions_endpoint,
    normalize_openai_usage,
    post_chat_completions,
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
        send_thinking: bool = True,
        send_response_format_json: bool = True,
        strict_usage: bool = True,
        provider_name: str = "deepseek_http",
        follow_redirects: bool | None = None,
        allow_missing_api_key: bool = False,
    ) -> None:
        effective_api_key = api_key.strip()
        if not effective_api_key and not allow_missing_api_key:
            raise LLMConfigurationError("DEEPSEEK_API_KEY is required")
        if thinking_mode not in {None, "enabled", "disabled"}:
            raise LLMConfigurationError("DeepSeek thinking mode is invalid")

        self._api_key = effective_api_key
        self._http_client = http_client
        self._endpoint = chat_completions_endpoint(base_url, label="DeepSeek")
        self._thinking_mode = thinking_mode
        self._send_thinking = bool(send_thinking)
        self._send_response_format_json = bool(send_response_format_json)
        self._strict_usage = bool(strict_usage)
        self._provider_name = provider_name
        self._follow_redirects = follow_redirects

    async def complete(self, request: LLMProviderRequest) -> LLMResponse:
        if not self._api_key:
            raise LLMConfigurationError(
                "DEEPSEEK_API_KEY is required when no user BYOK key is configured",
                details={
                    "provider": self._provider_name,
                    "reason": "platform_llm_unavailable",
                },
            )
        payload = await post_chat_completions(
            http_client=self._http_client,
            endpoint=self._endpoint,
            api_key=self._api_key,
            payload=self._request_payload(request),
            provider_name=self._provider_name,
            label="DeepSeek",
            parse_structured_error=True,
            follow_redirects=self._follow_redirects,
        )
        return _normalize_response(
            payload,
            requested_model=request.model,
            strict_usage=self._strict_usage,
            provider_name=self._provider_name,
        )

    def _request_payload(self, request: LLMProviderRequest) -> dict[str, object]:
        payload: dict[str, object] = {
            "model": request.model,
            "messages": [
                {"role": message.role, "content": _serialize_text_content(message.content)}
                for message in request.messages
            ],
            "stream": False,
        }
        if request.output_mode == "json_object" and self._send_response_format_json:
            payload["response_format"] = {"type": "json_object"}
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.max_output_tokens is not None:
            payload["max_tokens"] = request.max_output_tokens
        if self._send_thinking:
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
    strict_usage: bool = True,
    provider_name: str = "deepseek_http",
) -> LLMResponse:
    choices = payload.get("choices")
    if not isinstance(choices, list):
        raise _shape_error("DeepSeek choices must be a list", field="choices")
    if not choices:
        raise LLMEmptyResponseError(
            "DeepSeek returned no completion choices",
            details={"provider": provider_name},
        )

    choice = _mapping_field(choices[0], field="choices[0]")
    message = _mapping_field(choice.get("message"), field="choices[0].message")
    content = message.get("content")
    if content is None:
        raise LLMEmptyResponseError(
            "DeepSeek returned empty message content",
            details={"provider": provider_name},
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
    if strict_usage:
        finish_reason: str | None = _required_string(
            choice.get("finish_reason"),
            field="choices[0].finish_reason",
        )
    else:
        raw_finish = choice.get("finish_reason")
        finish_reason = raw_finish if isinstance(raw_finish, str) and raw_finish.strip() else "stop"
    model = _optional_string(payload.get("model"), field="model") or requested_model
    response_id = _optional_string(payload.get("id"), field="id")
    usage = normalize_openai_usage(
        payload.get("usage"),
        strict=strict_usage,
        provider_name=provider_name,
        label="DeepSeek",
    )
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

    usage_metadata: dict[str, JSONValue] = dict(usage.to_metadata()) if usage is not None else {}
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
            "provider": provider_name,
            "response_type": response_type,
            "response_metadata": response_metadata,
            "additional_kwargs": additional_kwargs,
            "usage_metadata": usage_metadata,
        },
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


def _shape_error(message: str, *, field: str) -> LLMResponseShapeError:
    return LLMResponseShapeError(
        message,
        details={
            "provider": "deepseek_http",
            "field": field,
        },
    )


__all__ = ["DeepSeekHTTPProvider", "DeepSeekThinkingMode"]
