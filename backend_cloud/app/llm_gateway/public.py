"""Stable public surface for the LLM gateway."""

from app.llm_gateway.contracts import (
    LLMCallContext,
    LLMClient,
    LLMMessage,
)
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
from app.llm_gateway.runtime import (
    LLMRuntime,
    build_llm_runtime,
)

__all__ = [
    "LLMAuthenticationError",
    "LLMCallContext",
    "LLMClient",
    "LLMClientError",
    "LLMConfigurationError",
    "LLMInvocationError",
    "LLMMessage",
    "LLMQuotaError",
    "LLMRateLimitError",
    "LLMResponseShapeError",
    "LLMRuntime",
    "LLMTimeoutError",
    "LLMTransportError",
    "build_llm_runtime",
]
