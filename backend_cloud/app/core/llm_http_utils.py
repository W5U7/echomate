"""Shared pure helpers for OpenAI-compatible HTTP endpoints and secret redaction."""

from __future__ import annotations

import re


CHAT_COMPLETIONS_PATH = "/chat/completions"
_BEARER_TOKEN_PATTERN = re.compile(r"(?i)\bbearer\s+[^\s,;\"'}]+")


def redact_secret_preview(value: str, *, secret: str, max_length: int = 500) -> str:
    """Strip explicit API keys and Bearer tokens before surfacing upstream error previews."""
    sanitized = value.replace(secret, "[REDACTED]") if secret else value
    sanitized = _BEARER_TOKEN_PATTERN.sub("Bearer [REDACTED]", sanitized)
    return sanitized[:max_length]


def build_chat_completions_endpoint(base_url: str) -> str:
    """Resolve an OpenAI-compatible `/chat/completions` URL from a normalized base URL."""
    normalized = base_url.strip().rstrip("/")
    if normalized.endswith(CHAT_COMPLETIONS_PATH):
        return normalized
    if normalized.endswith("/v1"):
        return f"{normalized}{CHAT_COMPLETIONS_PATH}"
    return f"{normalized}/v1{CHAT_COMPLETIONS_PATH}"


__all__ = [
    "CHAT_COMPLETIONS_PATH",
    "build_chat_completions_endpoint",
    "redact_secret_preview",
]
