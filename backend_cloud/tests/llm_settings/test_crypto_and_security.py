from __future__ import annotations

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
    allow_private_llm_endpoints,
    sanitize_and_validate_api_key,
    validate_custom_base_url,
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
