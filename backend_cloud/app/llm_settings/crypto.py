from __future__ import annotations

import base64
import hashlib
import os
from typing import Final

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from app.core.config import settings


_ENVELOPE_VERSION: Final[str] = "v1:"
_NONCE_BYTES: Final[int] = 12
_KEY_SALT: Final[bytes] = b"echomate-user-llm-key-v1-salt"
_KEY_INFO: Final[bytes] = b"echomate.user_llm_slot.api_key.aes256gcm.v1"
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
