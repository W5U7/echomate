from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import time
from typing import Final

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core.config import settings


_ENVELOPE_VERSION: Final[str] = "v1:"
_NONCE_BYTES: Final[int] = 12
_KEY_SALT: Final[bytes] = b"echomate-user-llm-key-v1-salt"
_KEY_INFO: Final[bytes] = b"echomate.user_llm_slot.api_key.aes256gcm.v1"
_VERIFY_TOKEN_INFO: Final[bytes] = b"echomate.user_llm_slot.verify_token.v1"
_VERIFY_TOKEN_TTL_SECONDS: Final[int] = 600
_KNOWN_KEY_PREFIXES: Final[tuple[str, ...]] = (
    "sk-proj-",
    "sk-ant-",
    "sk-or-v1-",
    "sk-or-",
    "sk-",
)


def _derive_key(secret_key: str, *, info: bytes) -> bytes:
    if not isinstance(secret_key, str) or len(secret_key) < 16:
        raise ValueError("SECRET_KEY is not configured for encryption")
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=_KEY_SALT,
        info=info,
    )
    return hkdf.derive(secret_key.encode("utf-8"))


def derive_llm_key_cipher_key(secret_key: str | None = None) -> bytes:
    return _derive_key(secret_key or settings.SECRET_KEY, info=_KEY_INFO)


def encrypt_api_key(
    plaintext: str,
    *,
    user_id: int,
    slot: str,
    secret_key: str | None = None,
) -> str:
    if not plaintext:
        raise ValueError("API key plaintext must not be empty")
    key = derive_llm_key_cipher_key(secret_key)
    nonce = os.urandom(_NONCE_BYTES)
    aad = f"{user_id}:{slot}".encode("utf-8")
    ciphertext = AESGCM(key).encrypt(nonce, plaintext.encode("utf-8"), aad)
    encoded = base64.urlsafe_b64encode(nonce + ciphertext).decode("ascii")
    return f"{_ENVELOPE_VERSION}{encoded}"


def decrypt_api_key(
    token: str,
    *,
    user_id: int,
    slot: str,
    secret_key: str | None = None,
) -> str:
    if not isinstance(token, str) or not token.startswith(_ENVELOPE_VERSION):
        raise ValueError("Unsupported encrypted API key format")
    raw = base64.urlsafe_b64decode(token[len(_ENVELOPE_VERSION) :].encode("ascii"))
    if len(raw) <= _NONCE_BYTES + 16:
        raise ValueError("Encrypted API key payload is truncated")
    nonce = raw[:_NONCE_BYTES]
    ciphertext = raw[_NONCE_BYTES:]
    key = derive_llm_key_cipher_key(secret_key)
    aad = f"{user_id}:{slot}".encode("utf-8")
    plaintext_bytes = AESGCM(key).decrypt(nonce, ciphertext, aad)
    return plaintext_bytes.decode("utf-8")


def mask_api_key(plaintext: str) -> str:
    cleaned = plaintext.strip()
    if len(cleaned) <= 2:
        return "••••••"
    if len(cleaned) < 10:
        return f"••••••{cleaned[-2:]}"

    prefix = cleaned[:3]
    for candidate in _KNOWN_KEY_PREFIXES:
        if cleaned.startswith(candidate) and len(cleaned) - len(candidate) >= 4:
            prefix = candidate
            break
    if len(prefix) > 7:
        prefix = prefix[:7]
    return f"{prefix}••••••{cleaned[-4:]}"


def compute_key_fingerprint(plaintext: str) -> str:
    digest = hashlib.sha256(plaintext.strip().encode("utf-8")).hexdigest()
    return f"fp:{digest[:8]}"


def issue_verification_token(
    *,
    user_id: int,
    slot: str,
    base_url: str,
    model: str,
    key_fingerprint: str,
    compat_send_thinking: bool,
    compat_json_object: bool,
    latency_ms: int,
    now_ts: int | None = None,
    secret_key: str | None = None,
) -> str:
    ts = int(time.time()) if now_ts is None else int(now_ts)
    payload = {
        "u": user_id,
        "s": slot,
        "b": base_url,
        "m": model,
        "f": key_fingerprint,
        "t": bool(compat_send_thinking),
        "j": bool(compat_json_object),
        "l": max(0, int(latency_ms)),
        "ts": ts,
    }
    body = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    signing_key = _derive_key(secret_key or settings.SECRET_KEY, info=_VERIFY_TOKEN_INFO)
    sig = hmac.new(signing_key, body, hashlib.sha256).digest()
    body_b64 = base64.urlsafe_b64encode(body).decode("ascii")
    sig_b64 = base64.urlsafe_b64encode(sig).decode("ascii")
    return f"{body_b64}.{sig_b64}"


def verify_verification_token(
    token: str | None,
    *,
    user_id: int,
    slot: str,
    base_url: str,
    model: str,
    key_fingerprint: str,
    compat_send_thinking: bool,
    compat_json_object: bool,
    now_ts: int | None = None,
    secret_key: str | None = None,
) -> int | None:
    """Validate HMAC verification token; returns measured latency_ms if valid, else None."""
    if not token or "." not in token:
        return None
    parts = token.split(".", 1)
    if len(parts) != 2:
        return None
    try:
        body = base64.urlsafe_b64decode(parts[0].encode("ascii"))
        sig = base64.urlsafe_b64decode(parts[1].encode("ascii"))
    except Exception:
        return None

    signing_key = _derive_key(secret_key or settings.SECRET_KEY, info=_VERIFY_TOKEN_INFO)
    expected_sig = hmac.new(signing_key, body, hashlib.sha256).digest()
    if not hmac.compare_digest(sig, expected_sig):
        return None

    try:
        payload = json.loads(body.decode("utf-8"))
    except Exception:
        return None
    if not isinstance(payload, dict):
        return None

    current_ts = int(time.time()) if now_ts is None else int(now_ts)
    issued_ts = payload.get("ts")
    if not isinstance(issued_ts, int) or current_ts - issued_ts > _VERIFY_TOKEN_TTL_SECONDS or issued_ts > current_ts + 30:
        return None

    if (
        payload.get("u") != user_id
        or payload.get("s") != slot
        or payload.get("b") != base_url
        or payload.get("m") != model
        or payload.get("f") != key_fingerprint
        or payload.get("t") is not bool(compat_send_thinking)
        or payload.get("j") is not bool(compat_json_object)
    ):
        return None

    latency_ms = payload.get("l")
    return latency_ms if isinstance(latency_ms, int) and latency_ms >= 0 else 0
