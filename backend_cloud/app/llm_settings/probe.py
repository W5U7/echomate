from __future__ import annotations

import json
import re
import time
from collections.abc import Mapping
from dataclasses import dataclass

import httpx

from app.llm_gateway.public import (
    LLMAuthenticationError,
    LLMClientError,
    LLMInvocationError,
    LLMQuotaError,
    LLMRateLimitError,
    LLMTimeoutError,
    LLMTransportError,
)
from app.llm_settings.presets import LlmSlotKey
from app.llm_settings.security import (
    SSRFBlockedError,
    build_ssrf_safe_async_transport,
    validate_custom_base_url_ssrf_async,
)


_PROBE_TIMEOUT_SECONDS = 15.0
_CHAT_COMPLETIONS_PATH = "/chat/completions"
_MAX_PREVIEW_LEN = 500
_BEARER_TOKEN_PATTERN = re.compile(r"(?i)\bbearer\s+[^\s,;\"'}]+")


@dataclass(frozen=True, slots=True)
class LLMProbeResult:
    ok: bool
    latency_ms: int | None
    error_code: str | None
    message: str


def redact_secret_preview(value: str, *, secret: str) -> str:
    sanitized = value.replace(secret, "[REDACTED]") if secret else value
    sanitized = _BEARER_TOKEN_PATTERN.sub("Bearer [REDACTED]", sanitized)
    return sanitized[:_MAX_PREVIEW_LEN]


def build_chat_completions_endpoint(base_url: str) -> str:
    normalized = base_url.strip().rstrip("/")
    if normalized.endswith(_CHAT_COMPLETIONS_PATH):
        return normalized
    if normalized.endswith("/v1"):
        return f"{normalized}{_CHAT_COMPLETIONS_PATH}"
    return f"{normalized}/v1{_CHAT_COMPLETIONS_PATH}"


async def probe_llm_endpoint(
    *,
    slot: LlmSlotKey,
    base_url: str,
    model: str,
    api_key: str,
    compat_send_thinking: bool = True,
    compat_json_object: bool = True,
    http_client: httpx.AsyncClient | None = None,
    allow_private_network: bool | None = None,
) -> LLMProbeResult:
    """Execute a minimal server-side non-streaming connectivity probe with SSRF protection."""
    started = time.perf_counter()
    try:
        normalized_base_url = await validate_custom_base_url_ssrf_async(
            base_url,
            allow_private_network=allow_private_network,
        )
    except SSRFBlockedError as exc:
        return LLMProbeResult(
            ok=False,
            latency_ms=None,
            error_code="SSRF_BLOCKED",
            message=exc.message,
        )
    except Exception as exc:
        return LLMProbeResult(
            ok=False,
            latency_ms=None,
            error_code="INVALID_BASE_URL",
            message=redact_secret_preview(str(exc), secret=api_key) or "接口地址格式无效",
        )

    endpoint = build_chat_completions_endpoint(normalized_base_url)

    payload: dict[str, object] = {
        "model": model.strip(),
        "messages": [
            {
                "role": "user",
                "content": (
                    'Reply with {"ok":true} in json.'
                    if compat_json_object
                    else "ping"
                ),
            }
        ],
        "stream": False,
        "max_tokens": 16 if compat_json_object else 1,
    }
    if compat_json_object:
        payload["response_format"] = {"type": "json_object"}
    if slot == "text_primary" and compat_send_thinking:
        payload["thinking"] = {"type": "disabled"}

    owns_client = http_client is None
    client = http_client or httpx.AsyncClient(
        transport=build_ssrf_safe_async_transport(
            allow_private_network=allow_private_network,
        ),
        timeout=httpx.Timeout(_PROBE_TIMEOUT_SECONDS, connect=10.0),
        follow_redirects=False,
        trust_env=False,
    )
    try:
        response = await client.post(
            endpoint,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Accept": "application/json",
                "Content-Type": "application/json",
            },
            json=payload,
        )
        elapsed_ms = max(1, int((time.perf_counter() - started) * 1000))
        if 300 <= response.status_code < 400:
            return LLMProbeResult(
                ok=False,
                latency_ms=elapsed_ms,
                error_code="REDIRECT_BLOCKED",
                message="接口地址返回了重定向响应（3xx），出于安全策略已拦截，请填写最终的接口地址。",
            )
        if not response.is_success:
            code, msg = _map_http_status_to_feedback(response.status_code)
            return LLMProbeResult(
                ok=False,
                latency_ms=elapsed_ms,
                error_code=code,
                message=msg,
            )

        try:
            body = response.json()
        except (json.JSONDecodeError, UnicodeDecodeError):
            return LLMProbeResult(
                ok=False,
                latency_ms=elapsed_ms,
                error_code="RESPONSE_SHAPE_INVALID",
                message="上游接口未返回合法 JSON 响应，请核对 Base URL 是否指向 OpenAI 兼容接口。",
            )
        if not isinstance(body, Mapping) or not isinstance(body.get("choices"), list) or not body["choices"]:
            return LLMProbeResult(
                ok=False,
                latency_ms=elapsed_ms,
                error_code="RESPONSE_SHAPE_INVALID",
                message="接口返回成功但缺少 OpenAI 兼容的 choices 字段，请核对接口地址与协议兼容性。",
            )
        return LLMProbeResult(
            ok=True,
            latency_ms=elapsed_ms,
            error_code=None,
            message=f"连接正常 · 延迟 {elapsed_ms}ms",
        )
    except SSRFBlockedError as exc:
        return LLMProbeResult(
            ok=False,
            latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
            error_code="SSRF_BLOCKED",
            message=exc.message,
        )
    except (httpx.TimeoutException, TimeoutError):
        return LLMProbeResult(
            ok=False,
            latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
            error_code="TIMEOUT",
            message="无法连接到指定接口地址（请求超时），请检查地址拼写、代理设置或服务状态。",
        )
    except httpx.TransportError:
        return LLMProbeResult(
            ok=False,
            latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
            error_code="NETWORK_ERROR",
            message="无法连接到指定接口地址（网络异常），请检查地址拼写、证书或网络连通性。",
        )
    except LLMClientError as exc:
        code, msg = map_llm_error_to_user_feedback(exc, secret=api_key)
        return LLMProbeResult(
            ok=False,
            latency_ms=max(1, int((time.perf_counter() - started) * 1000)),
            error_code=code,
            message=msg,
        )
    finally:
        if owns_client:
            await client.aclose()


def _map_http_status_to_feedback(status_code: int) -> tuple[str, str]:
    if status_code in {401, 403}:
        return (
            "AUTH_FAILED",
            "API Key 无效、已过期或无权访问该模型，请检查密钥是否复制完整。",
        )
    if status_code == 402:
        return (
            "UPSTREAM_QUOTA_EXCEEDED",
            "该自定义密钥对应的服务商账户余额不足，请前往服务商控制台充值。",
        )
    if status_code == 404:
        return (
            "MODEL_OR_ENDPOINT_NOT_FOUND",
            "接口地址或模型名称不存在（404），请核对 Base URL（通常以 /v1 结尾）与 Model ID。",
        )
    if status_code in {400, 422}:
        return (
            "UNSUPPORTED_PARAMS",
            "上游网关拒绝了请求参数（400/422）。若使用非 DeepSeek 兼容接口，请在「高级兼容选项」中关闭 thinking 参数或结构化输出后重试。",
        )
    if status_code == 408:
        return (
            "TIMEOUT",
            "无法连接到指定接口地址（超时），请检查地址拼写、代理设置或服务状态。",
        )
    if status_code == 429:
        return (
            "RATE_LIMITED",
            "触发服务商请求频率或配额限制（429），请稍后重试或检查账户 Tier 限额。",
        )
    if 500 <= status_code <= 599:
        return (
            "NETWORK_ERROR",
            "上游模型服务暂时不可用（5xx），请稍后重试。",
        )
    return (
        f"HTTP_{status_code}",
        f"上游模型接口返回错误（HTTP {status_code}），请核对配置后重试。",
    )


def map_llm_error_to_user_feedback(
    exc: Exception,
    *,
    secret: str = "",
) -> tuple[str, str]:
    """Map LLM gateway errors to standardized Module A error codes and Chinese guidance."""
    if isinstance(exc, SSRFBlockedError):
        return ("SSRF_BLOCKED", exc.message)
    cause = getattr(exc, "__cause__", None)
    if isinstance(cause, SSRFBlockedError):
        return ("SSRF_BLOCKED", cause.message)

    details = getattr(exc, "details", None)
    status_code = details.get("status_code") if isinstance(details, dict) else None

    if isinstance(exc, LLMAuthenticationError):
        return _map_http_status_to_feedback(401)
    if isinstance(exc, LLMQuotaError):
        return _map_http_status_to_feedback(402)
    if isinstance(exc, LLMRateLimitError):
        return _map_http_status_to_feedback(429)
    if isinstance(exc, LLMTimeoutError):
        return _map_http_status_to_feedback(408)
    if isinstance(exc, LLMTransportError):
        return (
            "NETWORK_ERROR",
            "无法连接到指定接口地址（服务暂不可用或网络异常），请检查地址拼写或服务状态。",
        )
    if isinstance(exc, LLMInvocationError):
        if status_code == 404:
            return _map_http_status_to_feedback(404)
        if status_code in {400, 422}:
            return _map_http_status_to_feedback(400)
    fallback = redact_secret_preview(str(exc), secret=secret) or "上游模型服务调用失败"
    code = getattr(exc, "code", None)
    return (str(code) if isinstance(code, str) and code else "LLM_RUNTIME_ERROR", fallback)
