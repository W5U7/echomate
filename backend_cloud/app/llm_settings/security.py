from __future__ import annotations

import asyncio
import ipaddress
import re
import socket
import ssl
import time
import typing
from urllib.parse import urlsplit

import httpcore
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
        "fd00:ec2::254",
    }
)
_CLOUD_METADATA_IPV4 = frozenset({"169.254.169.254", "100.100.100.200"})
_AWS_IPV6_METADATA_IP = ipaddress.IPv6Address("fd00:ec2::254")
_NAT64_WELL_KNOWN_PREFIX = ipaddress.IPv6Network("64:ff9b::/96")
_NAT64_LOCAL_USE_PREFIX = ipaddress.IPv6Network("64:ff9b:1::/48")
_IPV4_TRANSLATED_PREFIX = ipaddress.IPv6Network("::ffff:0:0:0/96")
_IPV4_COMPATIBLE_PREFIX = ipaddress.IPv6Network("::/96")
_MAX_CONNECT_ATTEMPT_IPS = 8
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


def _extract_embedded_ipv4s(ip: ipaddress.IPv6Address) -> tuple[ipaddress.IPv4Address, ...]:
    """Extract all IPv4 addresses embedded inside IPv6 transition/translation formats."""
    embedded: list[ipaddress.IPv4Address] = []
    if ip.ipv4_mapped is not None:
        embedded.append(ip.ipv4_mapped)
    if ip.sixtofour is not None:
        embedded.append(ip.sixtofour)
    if ip.teredo is not None:
        embedded.append(ip.teredo[0])
        embedded.append(ip.teredo[1])
    if (
        ip in _NAT64_WELL_KNOWN_PREFIX
        or ip in _NAT64_LOCAL_USE_PREFIX
        or ip in _IPV4_TRANSLATED_PREFIX
        or (ip in _IPV4_COMPATIBLE_PREFIX and not ip.is_unspecified and not ip.is_loopback)
    ):
        embedded.append(ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF))
    return tuple(embedded)


def _ip_is_metadata(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address):
        if ip == _AWS_IPV6_METADATA_IP:
            return True
        if any(_ip_is_metadata(v4) for v4 in _extract_embedded_ipv4s(ip)):
            return True
    elif str(ip) in _CLOUD_METADATA_IPV4:
        return True
    return ip.is_link_local


def _ip_is_private_or_reserved(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if _ip_is_metadata(ip):
        return True
    if isinstance(ip, ipaddress.IPv6Address):
        if any(_ip_is_private_or_reserved(v4) for v4 in _extract_embedded_ipv4s(ip)):
            return True
    return (
        not ip.is_global
        or ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def _normalize_hostname(hostname: str) -> str:
    lowered = hostname.strip().lower().rstrip(".")
    if lowered.startswith("[") and lowered.endswith("]"):
        lowered = lowered[1:-1]
    return lowered


def _check_host_static(hostname: str, *, allow_private_network: bool) -> None:
    lowered = _normalize_hostname(hostname)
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

    # Guard against urlsplit vs httpx.URL IDNA/Unicode-dot differential parsing
    # (e.g. "http://169。254。169。254/v1" -> httpx_url.host == "169.254.169.254").
    canonical_hosts: list[str] = [httpx_url.host]
    try:
        raw_ascii_host = httpx_url.raw_host.decode("ascii")
        if raw_ascii_host and raw_ascii_host not in canonical_hosts:
            canonical_hosts.append(raw_ascii_host)
    except UnicodeDecodeError as exc:
        raise ValidationError("接口地址主机名编码无效", code="INVALID_BASE_URL") from exc
    for candidate_host in canonical_hosts:
        _check_host_static(candidate_host, allow_private_network=effective_allow_private)
    return normalized


async def _resolve_and_validate_ips(
    hostname: str,
    port: int,
    *,
    allow_private_network: bool,
    timeout: float | None = None,
) -> list[str]:
    cleaned_host = _normalize_hostname(hostname)
    _check_host_static(cleaned_host, allow_private_network=allow_private_network)
    try:
        ip = ipaddress.ip_address(cleaned_host.split("%", 1)[0])
        return [str(ip)]
    except ValueError:
        pass

    loop = asyncio.get_running_loop()
    getaddrinfo_coro = loop.getaddrinfo(cleaned_host, port, type=socket.SOCK_STREAM)
    if timeout is not None:
        infos = await asyncio.wait_for(getaddrinfo_coro, timeout=timeout)
    else:
        infos = await getaddrinfo_coro
    validated_ips: list[str] = []
    seen: set[str] = set()
    for info in infos:
        sockaddr = info[4]
        if not sockaddr:
            continue
        raw_ip = str(sockaddr[0]).split("%", 1)[0]
        try:
            resolved_ip = ipaddress.ip_address(raw_ip)
        except ValueError:
            continue
        if _ip_is_metadata(resolved_ip):
            raise SSRFBlockedError(
                "出于安全策略限制，目标域名解析到了受禁用的链路本地或云元数据地址",
                code="SSRF_BLOCKED",
            )
        if not allow_private_network and _ip_is_private_or_reserved(resolved_ip):
            raise SSRFBlockedError(
                "出于安全策略限制，当前部署已关闭内网与本地回环地址访问，目标域名解析到了内网或保留地址（可设置 LLM_ALLOW_PRIVATE_ENDPOINTS=true 开启）",
                code="SSRF_BLOCKED",
            )
        ip_str = str(resolved_ip)
        if ip_str not in seen:
            seen.add(ip_str)
            validated_ips.append(ip_str)
    return validated_ips


async def validate_custom_base_url_ssrf_async(
    raw_url: str,
    *,
    allow_private_network: bool | None = None,
) -> str:
    """Validate URL syntax + resolve DNS and verify all resolved IPs against SSRF policy."""
    effective_allow_private = (
        allow_private_llm_endpoints() if allow_private_network is None else allow_private_network
    )
    normalized = validate_custom_base_url(
        raw_url,
        allow_private_network=effective_allow_private,
    )
    httpx_url = httpx.URL(normalized)
    hostname = httpx_url.raw_host.decode("ascii") or httpx_url.host
    assert hostname
    port = httpx_url.port or (443 if httpx_url.scheme.lower() == "https" else 80)

    try:
        await _resolve_and_validate_ips(
            hostname,
            port,
            allow_private_network=effective_allow_private,
            timeout=5.0,
        )
    except (socket.gaierror, TimeoutError):
        # Let outbound HTTP client surface a clear transport/DNS/timeout error if resolution fails;
        # SSRFSafeNetworkBackend still enforces DNS resolution + IP pinning before opening TCP.
        return normalized
    return normalized


class SSRFSafeNetworkBackend(httpcore.AsyncNetworkBackend):
    """DNS-pinned AsyncNetworkBackend that validates every resolved IP before opening TCP."""

    def __init__(
        self,
        *,
        allow_private_network: bool | None = None,
        inner: httpcore.AsyncNetworkBackend | None = None,
    ) -> None:
        self._allow_private_network = allow_private_network
        self._inner = inner or httpcore.AnyIOBackend()

    async def connect_tcp(
        self,
        host: str,
        port: int,
        timeout: float | None = None,
        local_address: str | None = None,
        socket_options: typing.Iterable[typing.Any] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        effective_allow_private = (
            allow_private_llm_endpoints()
            if self._allow_private_network is None
            else self._allow_private_network
        )
        deadline = time.monotonic() + timeout if timeout is not None else None
        dns_timeout = timeout if timeout is not None else 10.0
        try:
            validated_ips = await _resolve_and_validate_ips(
                host,
                port,
                allow_private_network=effective_allow_private,
                timeout=dns_timeout,
            )
        except TimeoutError as exc:
            raise httpcore.ConnectTimeout(f"DNS resolution timed out for {host}") from exc
        except socket.gaierror as exc:
            raise httpcore.ConnectError(f"DNS resolution failed for {host}") from exc

        if not validated_ips:
            raise httpcore.ConnectError(f"No IP addresses resolved for {host}")

        last_exc: Exception | None = None
        for ip_addr in validated_ips[:_MAX_CONNECT_ATTEMPT_IPS]:
            remaining: float | None = None
            if deadline is not None:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise httpcore.ConnectTimeout(f"Connection timed out for {host}") from last_exc
            try:
                return await self._inner.connect_tcp(
                    host=ip_addr,
                    port=port,
                    timeout=remaining,
                    local_address=local_address,
                    socket_options=socket_options,
                )
            except (httpcore.ConnectError, httpcore.ConnectTimeout) as exc:
                last_exc = exc
        assert last_exc is not None
        raise last_exc

    async def connect_unix_socket(
        self,
        path: str,
        timeout: float | None = None,
        socket_options: typing.Iterable[typing.Any] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        raise SSRFBlockedError(
            "出于安全策略限制，禁止通过 Unix Socket 发起模型请求",
            code="SSRF_BLOCKED",
        )

    async def sleep(self, seconds: float) -> None:
        await self._inner.sleep(seconds)


def build_ssrf_safe_async_transport(
    *,
    allow_private_network: bool | None = None,
    limits: httpx.Limits | None = None,
    verify: ssl.SSLContext | str | bool = True,
    inner_backend: httpcore.AsyncNetworkBackend | None = None,
) -> httpx.AsyncHTTPTransport:
    """Create an httpx AsyncHTTPTransport pinned to validated IPs to prevent DNS rebinding."""
    transport = httpx.AsyncHTTPTransport(
        verify=verify,
        limits=limits
        or httpx.Limits(
            max_connections=32,
            max_keepalive_connections=10,
            keepalive_expiry=60.0,
        ),
        trust_env=False,
    )
    pool = getattr(transport, "_pool", None)
    if not isinstance(pool, httpcore.AsyncConnectionPool):
        raise RuntimeError(
            "Unexpected httpx AsyncHTTPTransport pool type; cannot attach SSRF-safe network backend"
        )
    pool._network_backend = SSRFSafeNetworkBackend(
        allow_private_network=allow_private_network,
        inner=inner_backend,
    )
    return transport
