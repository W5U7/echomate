from __future__ import annotations

import json
import re
from collections.abc import Mapping

import httpx

from app.llm_gateway.contracts import JSONValue, LLMUsage
from app.llm_gateway.errors import (
    LLMAuthenticationError,
    LLMClientError,
    LLMConfigurationError,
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


def chat_completions_endpoint(base_url: str, *, label: str) -> str:
    normalized = base_url.strip().rstrip("/")
    if not normalized:
        raise LLMConfigurationError(f"{label} base URL is required")
    try:
        parsed = httpx.URL(normalized)
    except httpx.InvalidURL as exc:
        raise LLMConfigurationError(f"{label} base URL is invalid") from exc
    if parsed.scheme not in {"http", "https"} or not parsed.host:
        raise LLMConfigurationError(f"{label} base URL must be an absolute HTTP URL")
    if parsed.query or parsed.fragment:
        raise LLMConfigurationError(f"{label} base URL must not contain query or fragment")

    if normalized.endswith(_CHAT_COMPLETIONS_PATH):
        return normalized
    if normalized.endswith("/v1"):
        return f"{normalized}{_CHAT_COMPLETIONS_PATH}"
    return f"{normalized}/v1{_CHAT_COMPLETIONS_PATH}"


def response_json(
    response: httpx.Response,
    *,
    api_key: str,
    provider_name: str,
    label: str,
) -> Mapping[str, object]:
    try:
        payload = response.json()
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise LLMResponseShapeError(
            f"{label} response is not valid JSON",
            details={
                "provider": provider_name,
                "status_code": response.status_code,
                "response_body_preview": safe_preview(response.text, secret=api_key),
            },
        ) from exc
    if not isinstance(payload, Mapping):
        raise LLMResponseShapeError(
            f"{label} response must be a JSON object",
            details={
                "provider": provider_name,
                "status_code": response.status_code,
            },
        )
    return payload


def usage_metadata(usage: LLMUsage | None) -> dict[str, JSONValue]:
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


def http_error(
    response: httpx.Response,
    *,
    api_key: str,
    provider_name: str,
    label: str,
    parse_structured_error: bool = False,
) -> LLMClientError:
    status_code = response.status_code
    details = (
        _structured_error_details(response, api_key=api_key, provider_name=provider_name)
        if parse_structured_error
        else {
            "provider": provider_name,
            "status_code": status_code,
            "response_body_preview": safe_preview(response.text, secret=api_key),
        }
    )
    if status_code == 408:
        return LLMTimeoutError(f"{label} request timed out", details=details)
    if status_code in {401, 403}:
        return LLMAuthenticationError(f"{label} authentication failed", details=details)
    if status_code == 402:
        return LLMQuotaError(f"{label} quota is exhausted", details=details)
    if status_code == 429:
        return LLMRateLimitError(
            retry_after_seconds=retry_after_seconds(response.headers.get("retry-after")),
            details=details,
        )
    if 500 <= status_code <= 599:
        return LLMTransportError(
            f"{label} service is temporarily unavailable",
            details=details,
        )
    return LLMInvocationError(f"{label} request was rejected", details=details)


def _structured_error_details(
    response: httpx.Response,
    *,
    api_key: str,
    provider_name: str,
) -> dict[str, object]:
    details: dict[str, object] = {
        "provider": provider_name,
        "status_code": response.status_code,
    }
    request_id = response.headers.get("x-request-id")
    if request_id:
        details["request_id"] = safe_preview(request_id, secret=api_key)[:128]

    try:
        payload = response.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        preview = safe_preview(response.text, secret=api_key)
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
            details[target_key] = safe_preview(value, secret=api_key)
    message = error.get("message")
    if isinstance(message, str) and message:
        details["provider_error_message"] = safe_preview(message, secret=api_key)
    return details


def retry_after_seconds(value: str | None) -> float | None:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed >= 0 else None


def safe_preview(value: str, *, secret: str) -> str:
    sanitized = value.replace(secret, "[REDACTED]") if secret else value
    sanitized = _BEARER_TOKEN_PATTERN.sub("Bearer [REDACTED]", sanitized)
    return sanitized[:_MAX_ERROR_PREVIEW_LENGTH]


__all__ = [
    "chat_completions_endpoint",
    "http_error",
    "response_json",
    "retry_after_seconds",
    "safe_preview",
    "usage_metadata",
]
