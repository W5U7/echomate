from __future__ import annotations

import asyncio
import socket

import httpcore
import pytest

from app.core.config import settings
from app.core.errors import ValidationError
from app.llm_settings.crypto import (
    compute_key_fingerprint,
    decrypt_api_key,
    encrypt_api_key,
    mask_api_key,
)
from app.llm_settings.security import (
    SSRFBlockedError,
    SSRFSafeNetworkBackend,
    allow_private_llm_endpoints,
    build_ssrf_safe_async_transport,
    sanitize_and_validate_api_key,
    validate_custom_base_url,
    validate_custom_base_url_ssrf_async,
)


def _sample_key(suffix: str = "a8f2") -> str:
    return "sk-" + "test-sample-key-" + suffix


def test_encrypt_decrypt_roundtrip_and_aad_binding() -> None:
    secret = _sample_key("9z1k")
    c1 = encrypt_api_key(secret, user_id=42, slot="text_primary")
    c2 = encrypt_api_key(secret, user_id=42, slot="text_primary")

    assert c1.startswith("v1:")
    assert c1 != c2  # Fresh random nonce per call
    assert secret not in c1
    assert decrypt_api_key(c1, user_id=42, slot="text_primary") == secret
    assert decrypt_api_key(c2, user_id=42, slot="text_primary") == secret

    # Cross-user or cross-slot ciphertext swap MUST fail AAD verification
    with pytest.raises(Exception):
        decrypt_api_key(c1, user_id=43, slot="text_primary")
    with pytest.raises(Exception):
        decrypt_api_key(c1, user_id=42, slot="vision_observation")

    # Tampered ciphertext MUST fail authentication tag
    tampered = c1[:-2] + ("AA" if not c1.endswith("AA") else "BB")
    with pytest.raises(Exception):
        decrypt_api_key(tampered, user_id=42, slot="text_primary")


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("sk-" + "demo-value-a8f2", "sk-••••••a8f2"),
        ("sk-proj-" + "demo-value-99bb", "sk-proj••••••99bb"),
        ("sk-ant-" + "demo-value-44cc", "sk-ant-••••••44cc"),
        ("custom-token-1234", "cus••••••1234"),
        ("short99", "••••••99"),
        ("ab", "••••••"),
    ],
)
def test_mask_api_key_follows_reveal_never_format(raw: str, expected: str) -> None:
    masked = mask_api_key(raw)
    assert masked == expected
    assert raw not in masked


def test_key_fingerprint_is_short_and_deterministic() -> None:
    key = _sample_key("1234")
    fp = compute_key_fingerprint(key)
    assert fp.startswith("fp:")
    assert len(fp) == 11
    assert fp == compute_key_fingerprint(f"  {key}  ")
    assert fp != compute_key_fingerprint(_sample_key("5678"))


def test_allow_private_llm_endpoints_respects_explicit_toggle_even_in_production(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "ENV", "production")
    monkeypatch.setattr(settings, "LLM_ALLOW_PRIVATE_ENDPOINTS", True)
    assert allow_private_llm_endpoints() is True
    assert (
        validate_custom_base_url("http://127.0.0.1:11434/v1/")
        == "http://127.0.0.1:11434/v1"
    )

    monkeypatch.setattr(settings, "LLM_ALLOW_PRIVATE_ENDPOINTS", False)
    assert allow_private_llm_endpoints() is False
    with pytest.raises(SSRFBlockedError):
        validate_custom_base_url("http://127.0.0.1:11434/v1/")


def test_sanitize_and_validate_api_key_cleans_clipboard_artifacts_and_rejects_bad_chars() -> None:
    expected = _sample_key("ef90")
    assert sanitize_and_validate_api_key(f'  "Bearer {expected}"  ') == expected
    assert sanitize_and_validate_api_key(f"  bearer   {expected}\n") == expected
    assert sanitize_and_validate_api_key(f"'{expected}'") == expected

    for bad in ("", "   ", "sk-has space", "sk-has\nnewline", "sk-包含中文", "Bearer   "):
        with pytest.raises(ValidationError):
            sanitize_and_validate_api_key(bad)


def test_validate_custom_base_url_syntax_and_ssrf_boundaries() -> None:
    assert (
        validate_custom_base_url(" https://api.deepseek.com/v1/ ", allow_private_network=False)
        == "https://api.deepseek.com/v1"
    )
    # Syntax rejections
    for bad_url in (
        "",
        "ftp://api.example.com/v1",
        "https://api.example.com/v1?token=1",
        "https://api.example.com/v1#frag",
        "https://user:pass@api.example.com/v1",
        "https:///no-host",
    ):
        with pytest.raises(ValidationError):
            validate_custom_base_url(bad_url, allow_private_network=True)

    # Production mode blocks loopback, private LAN, and metadata endpoints
    for blocked in (
        "http://127.0.0.1:11434/v1",
        "http://localhost:11434/v1",
        "http://[::1]:8000/v1",
        "http://10.0.0.5/v1",
        "http://172.16.1.2/v1",
        "http://192.168.1.10/v1",
        "http://169.254.169.254/latest/meta-data",
        "http://metadata.google.internal/v1",
        "http://ollama.local/v1",
    ):
        with pytest.raises(SSRFBlockedError):
            validate_custom_base_url(blocked, allow_private_network=False)

    # Local dev/self-hosted mode allows localhost/LAN Ollama but STILL blocks cloud metadata
    assert (
        validate_custom_base_url("http://127.0.0.1:11434/v1/", allow_private_network=True)
        == "http://127.0.0.1:11434/v1"
    )
    assert (
        validate_custom_base_url("http://localhost:8000/v1", allow_private_network=True)
        == "http://localhost:8000/v1"
    )
    with pytest.raises(SSRFBlockedError):
        validate_custom_base_url("http://169.254.169.254/v1", allow_private_network=True)
    with pytest.raises(SSRFBlockedError):
        validate_custom_base_url("http://metadata.google.internal/v1", allow_private_network=True)


def test_ssrf_blocks_cgnat_and_non_canonical_numeric_ipv4_hosts() -> None:
    # CGNAT (100.64.0.0/10) and IPv4-mapped CGNAT must be blocked when private endpoints are disabled
    for cgnat_url in (
        "http://100.64.0.1/v1",
        "http://[::ffff:100.64.0.1]/v1",
    ):
        with pytest.raises(SSRFBlockedError):
            validate_custom_base_url(cgnat_url, allow_private_network=False)

    # Decimal, hex, octal, and shorthand IPv4 encodings must always be rejected
    for encoded_ip_url in (
        "http://2130706433/v1",
        "http://0x7f000001/v1",
        "http://0177.0.0.1/v1",
        "http://127.1/v1",
        "http://2852039166/v1",
    ):
        with pytest.raises(SSRFBlockedError):
            validate_custom_base_url(encoded_ip_url, allow_private_network=False)
        with pytest.raises(SSRFBlockedError):
            validate_custom_base_url(encoded_ip_url, allow_private_network=True)


def _addrinfo_rows(ips: list[str], port: int = 443) -> list[tuple[object, ...]]:
    rows: list[tuple[object, ...]] = []
    for ip in ips:
        if ":" in ip:
            rows.append((socket.AF_INET6, socket.SOCK_STREAM, 0, "", (ip, port, 0, 0)))
        else:
            rows.append((socket.AF_INET, socket.SOCK_STREAM, 0, "", (ip, port)))
    return rows


@pytest.mark.asyncio
async def test_validate_custom_base_url_ssrf_async_blocks_dns_metadata_and_private_ips(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    dns_map: dict[str, list[str]] = {
        "meta.nip.io": ["169.254.169.254"],
        "ali-meta.example": ["100.100.100.200"],
        "ipv6-linklocal.example": ["fe80::1%eth0"],
        "aws-ipv6-imds.example": ["fd00:ec2::254"],
        "ipv4-mapped-meta.example": ["::ffff:169.254.169.254"],
        "mixed-meta.example": ["93.184.216.34", "169.254.169.254"],
        "loopback.nip.io": ["127.0.0.1"],
        "lan.nip.io": ["192.168.1.50"],
        "public.example": ["93.184.216.34"],
    }
    loop = asyncio.get_running_loop()

    async def fake_getaddrinfo(host: str, port: int, **_kwargs: object) -> list[tuple[object, ...]]:
        if host not in dns_map:
            raise socket.gaierror(socket.EAI_NONAME, "name not resolved")
        return _addrinfo_rows(dns_map[host], port=int(port))

    monkeypatch.setattr(loop, "getaddrinfo", fake_getaddrinfo)

    # Cloud metadata / link-local DNS resolutions MUST ALWAYS be blocked, even when private endpoints are enabled
    for host in (
        "meta.nip.io",
        "ali-meta.example",
        "ipv6-linklocal.example",
        "aws-ipv6-imds.example",
        "ipv4-mapped-meta.example",
        "mixed-meta.example",
    ):
        with pytest.raises(SSRFBlockedError):
            await validate_custom_base_url_ssrf_async(f"https://{host}/v1", allow_private_network=True)
        with pytest.raises(SSRFBlockedError):
            await validate_custom_base_url_ssrf_async(f"https://{host}/v1", allow_private_network=False)

    # Loopback / LAN DNS resolutions are blocked when allow_private_network=False, allowed when True
    for host in ("loopback.nip.io", "lan.nip.io"):
        with pytest.raises(SSRFBlockedError):
            await validate_custom_base_url_ssrf_async(f"http://{host}:11434/v1", allow_private_network=False)
        assert (
            await validate_custom_base_url_ssrf_async(f"http://{host}:11434/v1/", allow_private_network=True)
            == f"http://{host}:11434/v1"
        )

    # Public IP DNS resolution succeeds in both modes
    assert (
        await validate_custom_base_url_ssrf_async("https://public.example/v1/", allow_private_network=False)
        == "https://public.example/v1"
    )
    # Unresolvable domain defers cleanly to transport error instead of crashing validation
    assert (
        await validate_custom_base_url_ssrf_async("https://unresolvable.invalid/v1/", allow_private_network=False)
        == "https://unresolvable.invalid/v1"
    )


@pytest.mark.asyncio
async def test_ssrf_safe_network_backend_pins_resolved_ip_prevents_rebinding_and_blocks_unix_socket(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _FakeInnerBackend(httpcore.AsyncNetworkBackend):
        def __init__(self, *, fail_first: bool = False) -> None:
            self.connected: list[tuple[str, int]] = []
            self._fail_first = fail_first

        async def connect_tcp(
            self,
            host: str,
            port: int,
            timeout: float | None = None,
            local_address: str | None = None,
            socket_options: object = None,
        ) -> httpcore.AsyncNetworkStream:
            self.connected.append((host, port))
            if self._fail_first and len(self.connected) == 1:
                raise httpcore.ConnectError("first IP unreachable")
            return object()  # type: ignore[return-value]

        async def connect_unix_socket(
            self,
            path: str,
            timeout: float | None = None,
            socket_options: object = None,
        ) -> httpcore.AsyncNetworkStream:
            raise AssertionError("unix socket must never reach inner backend")

        async def sleep(self, seconds: float) -> None:
            return None

    loop = asyncio.get_running_loop()
    dns_responses = iter(
        [
            _addrinfo_rows(["93.184.216.34", "93.184.216.35"], port=443),
            _addrinfo_rows(["93.184.216.34"], port=443),  # preflight ok
            _addrinfo_rows(["169.254.169.254"], port=443),  # DNS rebind at connect time!
        ]
    )

    async def fake_getaddrinfo(host: str, port: int, **_kwargs: object) -> list[tuple[object, ...]]:
        _ = host, port
        return next(dns_responses)

    monkeypatch.setattr(loop, "getaddrinfo", fake_getaddrinfo)

    # 1. Connects directly to validated IP (falling over to 2nd validated IP on ConnectError)
    inner = _FakeInnerBackend(fail_first=True)
    backend = SSRFSafeNetworkBackend(allow_private_network=False, inner=inner)
    await backend.connect_tcp("api.example.com", 443)
    assert inner.connected == [("93.184.216.34", 443), ("93.184.216.35", 443)]

    # 2. DNS rebinding between preflight and connect_tcp is blocked before opening TCP
    assert (
        await validate_custom_base_url_ssrf_async("https://rebind.example/v1", allow_private_network=True)
        == "https://rebind.example/v1"
    )
    inner_rebind = _FakeInnerBackend()
    rebind_backend = SSRFSafeNetworkBackend(allow_private_network=True, inner=inner_rebind)
    with pytest.raises(SSRFBlockedError):
        await rebind_backend.connect_tcp("rebind.example", 443)
    assert inner_rebind.connected == []

    # 3. Unix socket connections are always blocked
    with pytest.raises(SSRFBlockedError):
        await rebind_backend.connect_unix_socket("/var/run/docker.sock")

    # 4. build_ssrf_safe_async_transport attaches SSRFSafeNetworkBackend to pool
    transport = build_ssrf_safe_async_transport(allow_private_network=False, inner_backend=inner_rebind)
    assert isinstance(transport._pool._network_backend, SSRFSafeNetworkBackend)  # type: ignore[attr-defined]
    await transport.aclose()

    # 5. Hanging DNS resolution respects connect timeout and raises httpcore.ConnectTimeout
    async def slow_getaddrinfo(host: str, port: int, **_kwargs: object) -> list[tuple[object, ...]]:
        _ = host, port
        await asyncio.sleep(5.0)
        return _addrinfo_rows(["93.184.216.34"], port=443)

    monkeypatch.setattr(loop, "getaddrinfo", slow_getaddrinfo)
    with pytest.raises(httpcore.ConnectTimeout):
        await rebind_backend.connect_tcp("tarpit-dns.example", 443, timeout=0.05)


@pytest.mark.asyncio
async def test_ssrf_blocks_unicode_dot_parser_differential_and_ipv6_nat64_metadata() -> None:
    # Differential urlsplit vs httpx.URL IDNA/Unicode-dot normalization bypasses
    for metadata_url in (
        "http://169\u3002254\u3002169\u3002254/v1",
        "http://169\uff0e254\uff0e169\uff0e254/v1",
        "http://metadata\u3002google\u3002internal/v1",
        "http://[64:ff9b::169.254.169.254]/v1",
        "http://[64:ff9b:1::169.254.169.254]/v1",
        "http://[::ffff:0:169.254.169.254]/v1",
        "http://[::169.254.169.254]/v1",
    ):
        with pytest.raises(SSRFBlockedError):
            validate_custom_base_url(metadata_url, allow_private_network=True)
        with pytest.raises(SSRFBlockedError):
            await validate_custom_base_url_ssrf_async(metadata_url, allow_private_network=True)

    # Fullwidth-dot loopback must be blocked when allow_private_network=False
    with pytest.raises(SSRFBlockedError):
        validate_custom_base_url("http://127\u30020\u30020\u30021/v1", allow_private_network=False)
    with pytest.raises(SSRFBlockedError):
        await validate_custom_base_url_ssrf_async(
            "http://127\u30020\u30020\u30021/v1",
            allow_private_network=False,
        )


@pytest.mark.asyncio
async def test_ssrf_safe_network_backend_enforces_total_deadline_across_multiple_ips(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _SlowFailBackend(httpcore.AsyncNetworkBackend):
        def __init__(self) -> None:
            self.attempts: list[tuple[str, float | None]] = []

        async def connect_tcp(
            self,
            host: str,
            port: int,
            timeout: float | None = None,
            local_address: str | None = None,
            socket_options: object = None,
        ) -> httpcore.AsyncNetworkStream:
            _ = port, local_address, socket_options
            self.attempts.append((host, timeout))
            await asyncio.sleep(0.06)
            raise httpcore.ConnectError("unreachable")

        async def connect_unix_socket(
            self,
            path: str,
            timeout: float | None = None,
            socket_options: object = None,
        ) -> httpcore.AsyncNetworkStream:
            raise AssertionError("unreachable")

        async def sleep(self, seconds: float) -> None:
            await asyncio.sleep(seconds)

    loop = asyncio.get_running_loop()

    async def many_ips_getaddrinfo(
        host: str,
        port: int,
        **_kwargs: object,
    ) -> list[tuple[object, ...]]:
        _ = host
        return _addrinfo_rows([f"93.184.216.{idx}" for idx in range(10, 25)], port=port)

    monkeypatch.setattr(loop, "getaddrinfo", many_ips_getaddrinfo)

    inner = _SlowFailBackend()
    backend = SSRFSafeNetworkBackend(allow_private_network=False, inner=inner)
    with pytest.raises(httpcore.ConnectTimeout):
        await backend.connect_tcp("multi-ip.example", 443, timeout=0.1)
    assert len(inner.attempts) <= 3


@pytest.mark.asyncio
async def test_ssrf_safe_transport_preserves_tls_sni_and_cert_verification_on_real_https(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    import datetime as dt
    import ssl

    import httpx
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "byok-sni.test")])
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=5))
        .not_valid_after(dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=1))
        .add_extension(
            x509.SubjectAlternativeName([x509.DNSName("byok-sni.test")]),
            critical=False,
        )
        .sign(key, hashes.SHA256())
    )
    cert_path = tmp_path / "cert.pem"
    key_path = tmp_path / "key.pem"
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key_path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.TraditionalOpenSSL,
            serialization.NoEncryption(),
        )
    )

    seen_sni: list[str | None] = []
    server_ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server_ctx.load_cert_chain(str(cert_path), str(key_path))
    server_ctx.sni_callback = lambda _sock, server_name, _ctx: seen_sni.append(server_name)
    client_ctx = ssl.create_default_context(cafile=str(cert_path))

    async def handle_client(
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
    ) -> None:
        await reader.read(4096)
        body = b'{"ok":true}'
        writer.write(
            b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: "
            + str(len(body)).encode()
            + b"\r\n\r\n"
            + body
        )
        await writer.drain()
        writer.close()
        await writer.wait_closed()

    server = await asyncio.start_server(handle_client, "127.0.0.1", 0, ssl=server_ctx)
    port = server.sockets[0].getsockname()[1]

    loop = asyncio.get_running_loop()
    orig_getaddrinfo = loop.getaddrinfo

    async def fake_getaddrinfo(
        host: str,
        port_arg: int,
        *args: object,
        **kwargs: object,
    ) -> list[tuple[object, ...]]:
        if host == "byok-sni.test":
            return _addrinfo_rows(["127.0.0.1"], port=port_arg)
        return await orig_getaddrinfo(host, port_arg, *args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(loop, "getaddrinfo", fake_getaddrinfo)
    try:
        # 1. With allow_private_network=True, pinned TCP -> 127.0.0.1 preserves TLS SNI & cert verification
        transport_ok = build_ssrf_safe_async_transport(
            allow_private_network=True,
            verify=client_ctx,
        )
        async with httpx.AsyncClient(transport=transport_ok, trust_env=False) as client:
            resp = await client.get(f"https://byok-sni.test:{port}/v1/models")
        assert resp.status_code == 200
        assert resp.json() == {"ok": True}
        assert seen_sni == ["byok-sni.test"]

        # 2. With allow_private_network=False, same domain resolving to 127.0.0.1 is blocked at connect time
        transport_blocked = build_ssrf_safe_async_transport(
            allow_private_network=False,
            verify=client_ctx,
        )
        async with httpx.AsyncClient(transport=transport_blocked, trust_env=False) as client:
            with pytest.raises(SSRFBlockedError):
                await client.get(f"https://byok-sni.test:{port}/v1/models")
    finally:
        server.close()
        await server.wait_closed()
