from __future__ import annotations

import ipaddress
import re
from urllib.parse import urlsplit

import httpx

from app.core.config import settings
from app.core.errors import AppError, ValidationError


_BEARER_PREFIX_RE = re.compile(r"^bearer(?:\s+|$)", re.IGNORECASE)
_NON_CANONICAL_NUMERIC_HOST_RE = re.compile(
    r"^(?:0x[0-9a-f]+|0[0-7]+|\d+)(?:\.(?:0x[0-9a-f]+|0[0-7]+|\d+)){0,3}$",
    re.IGNORECASE,
)
_CLOUD_METADATA_HOSTS = frozenset(
    {
        "169.254.169.254",
        "metadata.google.internal",
        "metadata.goog",
        "100.100.100.200",
    }
)
_BLOCKED_LOCAL_SUFFIXES = (".localhost", ".local", ".internal")
_MAX_API_KEY_LENGTH = 512
_MAX_BASE_URL_LENGTH = 512


class SSRFBlockedError(AppError):
    status_code = 400
    code = "SSRF_BLOCKED"


def allow_private_llm_endpoints() -> bool:
    """Controlled by explicit LLM_ALLOW_PRIVATE_ENDPOINTS setting (defaults to True for self-hosted)."""
    return bool(settings.LLM_ALLOW_PRIVATE_ENDPOINTS)


def sanitize_and_validate_api_key(raw: str) -> str:
    if not isinstance(raw, str):
        raise ValidationError("API Key 必须是字符串", code="INVALID_API_KEY")
    cleaned = raw.strip()
    if (cleaned.startswith('"') and cleaned.endswith('"')) or (
        cleaned.startswith("'") and cleaned.endswith("'")
    ):
        cleaned = cleaned[1:-1].strip()
    cleaned = _BEARER_PREFIX_RE.sub("", cleaned).strip()

    if not cleaned:
        raise ValidationError("API Key 不能为空", code="INVALID_API_KEY")
    if len(cleaned) > _MAX_API_KEY_LENGTH:
        raise ValidationError("API Key 长度超出限制", code="INVALID_API_KEY")
    if any(ord(ch) < 33 or ord(ch) > 126 for ch in cleaned):
        raise ValidationError(
            "API Key 包含空白、换行或非 ASCII 字符，请检查后重试",
            code="INVALID_API_KEY",
        )
    return cleaned


def _ip_is_metadata(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if isinstance(ip, ipaddress.IPv4Address) and str(ip) in {"169.254.169.254", "100.100.100.200"}:
        return True
    return ip.is_link_local


def _ip_is_private_or_reserved(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return (
        not ip.is_global
        or ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
        or str(ip) in {"169.254.169.254", "100.100.100.200"}
    )


def _check_host_static(hostname: str, *, allow_private_network: bool) -> None:
    lowered = hostname.strip().lower().rstrip(".")
    if not lowered:
        raise ValidationError("接口地址缺少有效主机名", code="INVALID_BASE_URL")
    if lowered in _CLOUD_METADATA_HOSTS:
        raise SSRFBlockedError(
            "出于安全策略限制，禁止访问云元数据服务地址",
            code="SSRF_BLOCKED",
        )

    try:
        ip = ipaddress.ip_address(lowered.split("%", 1)[0])
    except ValueError:
        ip = None

    if ip is not None:
        if _ip_is_metadata(ip):
            raise SSRFBlockedError(
                "出于安全策略限制，禁止访问链路本地或云元数据地址",
                code="SSRF_BLOCKED",
            )
        if not allow_private_network and _ip_is_private_or_reserved(ip):
            raise SSRFBlockedError(
                "出于安全策略限制，当前部署已关闭内网与本地回环地址访问（可设置 LLM_ALLOW_PRIVATE_ENDPOINTS=true 开启）",
                code="SSRF_BLOCKED",
            )
        return

    if _NON_CANONICAL_NUMERIC_HOST_RE.match(lowered):
        raise SSRFBlockedError(
            "出于安全策略限制，不支持非标准数字/十六进制/八进制 IP 地址格式，请使用标准域名或点分十进制 IP",
            code="SSRF_BLOCKED",
        )

    if not allow_private_network and (
        lowered == "localhost" or lowered.endswith(_BLOCKED_LOCAL_SUFFIXES)
    ):
        raise SSRFBlockedError(
            "出于安全策略限制，当前部署已关闭内网与本地回环地址访问（可设置 LLM_ALLOW_PRIVATE_ENDPOINTS=true 开启）",
            code="SSRF_BLOCKED",
        )


def validate_custom_base_url(
    raw_url: str,
    *,
    allow_private_network: bool | None = None,
) -> str:
    if not isinstance(raw_url, str):
        raise ValidationError("接口地址必须是字符串", code="INVALID_BASE_URL")
    normalized = raw_url.strip().rstrip("/")
    if not normalized:
        raise ValidationError("接口地址不能为空", code="INVALID_BASE_URL")
    if len(normalized) > _MAX_BASE_URL_LENGTH:
        raise ValidationError("接口地址长度超出限制", code="INVALID_BASE_URL")
    if any(ch.isspace() or ord(ch) < 32 for ch in normalized):
        raise ValidationError("接口地址不能包含空白或控制字符", code="INVALID_BASE_URL")

    parsed = urlsplit(normalized)
    if parsed.scheme.lower() not in {"http", "https"}:
        raise ValidationError("接口地址必须以 http:// 或 https:// 开头", code="INVALID_BASE_URL")
    if not parsed.hostname:
        raise ValidationError("接口地址缺少有效主机名", code="INVALID_BASE_URL")
    if parsed.username is not None or parsed.password is not None:
        raise ValidationError("接口地址不能包含内嵌认证凭据", code="INVALID_BASE_URL")
    if parsed.query or parsed.fragment:
        raise ValidationError(
            "接口地址不能包含查询参数（?）或锚点（#）",
            code="INVALID_BASE_URL",
        )
    try:
        _ = parsed.port
    except ValueError as exc:
        raise ValidationError("接口地址端口号无效", code="INVALID_BASE_URL") from exc

    effective_allow_private = (
        allow_private_llm_endpoints() if allow_private_network is None else allow_private_network
    )
    _check_host_static(parsed.hostname, allow_private_network=effective_allow_private)
    try:
        httpx_url = httpx.URL(normalized)
    except httpx.InvalidURL as exc:
        raise ValidationError("接口地址格式无效", code="INVALID_BASE_URL") from exc
    if not httpx_url.host:
        raise ValidationError("接口地址缺少有效主机名", code="INVALID_BASE_URL")
    return normalized
