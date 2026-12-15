from __future__ import annotations

from collections.abc import Mapping

from app.core.errors import ExternalServiceError


class LLMClientError(ExternalServiceError):
    code = "LLM_CLIENT_ERROR"
    retryable = False

    def __init__(
        self,
        message: str,
        *,
        details: object | None = None,
        retryable: bool | None = None,
    ) -> None:
        super().__init__(message, details=details)
        if retryable is not None:
            self.retryable = retryable


class LLMConfigurationError(LLMClientError):
    code = "LLM_CONFIGURATION_ERROR"


class LLMAuthenticationError(LLMClientError):
    code = "LLM_AUTHENTICATION_ERROR"


class LLMQuotaError(LLMClientError):
    code = "LLM_QUOTA_ERROR"


class LLMRateLimitError(LLMClientError):
    code = "LLM_RATE_LIMIT_ERROR"
    retryable = True

    def __init__(
        self,
        message: str = "LLM provider rate limit exceeded",
        *,
        retry_after_seconds: float | None = None,
        details: Mapping[str, object] | None = None,
    ) -> None:
        merged_details = dict(details or {})
        if retry_after_seconds is not None:
            merged_details["retry_after_seconds"] = retry_after_seconds
        super().__init__(message, details=merged_details)
        self.retry_after_seconds = retry_after_seconds


class LLMTimeoutError(LLMClientError):
    code = "LLM_TIMEOUT"
    retryable = True


class LLMTransportError(LLMClientError):
    code = "LLM_TRANSPORT_ERROR"
    retryable = True


class LLMInvocationError(LLMClientError):
    code = "LLM_INVOCATION_ERROR"


class LLMEmptyResponseError(LLMClientError):
    code = "LLM_EMPTY_RESPONSE"
    retryable = True


class LLMResponseShapeError(LLMClientError):
    code = "LLM_RESPONSE_SHAPE_INVALID"


class LLMIncompleteResponseError(LLMClientError):
    code = "LLM_RESPONSE_INCOMPLETE"


class LLMJSONDecodeError(LLMClientError):
    code = "LLM_JSON_DECODE_ERROR"


class LLMSchemaValidationError(LLMClientError):
    code = "LLM_SCHEMA_VALIDATION_ERROR"


class LLMRuntimeStateError(LLMClientError):
    code = "LLM_RUNTIME_STATE_ERROR"


__all__ = [
    "LLMAuthenticationError",
    "LLMClientError",
    "LLMConfigurationError",
    "LLMEmptyResponseError",
    "LLMIncompleteResponseError",
    "LLMInvocationError",
    "LLMJSONDecodeError",
    "LLMQuotaError",
    "LLMRateLimitError",
    "LLMResponseShapeError",
    "LLMRuntimeStateError",
    "LLMSchemaValidationError",
    "LLMTimeoutError",
    "LLMTransportError",
]
