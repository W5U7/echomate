from __future__ import annotations

from collections.abc import Mapping

import httpx

from app.llm_gateway.contracts import (
    JSONValue,
    LLMImagePart,
    LLMMessage,
    LLMProviderRequest,
    LLMResponse,
    LLMTextPart,
)
from app.llm_gateway.errors import (
    LLMConfigurationError,
    LLMEmptyResponseError,
    LLMResponseShapeError,
)
from app.llm_gateway.infrastructure._openai_compat_http import (
    chat_completions_endpoint,
    normalize_openai_usage,
    post_chat_completions,
)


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
        send_response_format_json: bool = True,
        follow_redirects: bool | None = None,
    ) -> None:
        self._api_key = api_key.strip()
        self._http_client = http_client
        self._endpoint = chat_completions_endpoint(base_url, label=provider_name)
        self._provider_name = provider_name
        self._api_key_env_name = api_key_env_name
        self._send_response_format_json = bool(send_response_format_json)
        self._follow_redirects = follow_redirects

    async def complete(self, request: LLMProviderRequest) -> LLMResponse:
        if not self._api_key:
            raise LLMConfigurationError(f"{self._api_key_env_name} is required")
        payload = await post_chat_completions(
            http_client=self._http_client,
            endpoint=self._endpoint,
            api_key=self._api_key,
            payload=self._request_payload(request),
            provider_name=self._provider_name,
            label=self._provider_name,
            follow_redirects=self._follow_redirects,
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
        if request.output_mode == "json_object" and self._send_response_format_json:
            payload["response_format"] = {"type": "json_object"}
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.max_output_tokens is not None:
            payload["max_tokens"] = request.max_output_tokens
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
    elif raw_content is None:
        content = ""
    elif isinstance(raw_content, list):
        text_parts = [
            item["text"]
            for item in raw_content
            if isinstance(item, Mapping) and isinstance(item.get("text"), str)
        ]
        content = "\n".join(text_parts)
    else:
        raise LLMResponseShapeError(
            f"{provider_name} choices[0].message.content must be a string, list, or null",
            details={"provider": provider_name, "field": "choices[0].message.content"},
        )

    finish_reason_raw = choice.get("finish_reason")
    finish_reason = (
        finish_reason_raw if isinstance(finish_reason_raw, str) and finish_reason_raw.strip() else None
    )
    model_raw = payload.get("model")
    model = model_raw if isinstance(model_raw, str) and model_raw else requested_model
    response_id_raw = payload.get("id")
    response_id = response_id_raw if isinstance(response_id_raw, str) and response_id_raw else None
    usage = normalize_openai_usage(payload.get("usage"))
    response_type_raw = payload.get("object")
    response_type = (
        response_type_raw
        if isinstance(response_type_raw, str) and response_type_raw
        else "chat.completion"
    )

    usage_metadata: dict[str, JSONValue] = dict(usage.to_metadata()) if usage is not None else {}

    response_metadata: dict[str, JSONValue] = {
        "model_name": model,
    }
    if finish_reason is not None:
        response_metadata["finish_reason"] = finish_reason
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


__all__ = ["OpenAICompatibleMultimodalProvider"]
