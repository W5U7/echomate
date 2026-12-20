from __future__ import annotations

import asyncio
from dataclasses import dataclass
import logging
from pathlib import Path
from urllib.parse import unquote, urlparse
from uuid import uuid4

from fastapi import UploadFile

from app.core.errors import ValidationError
from app.core.storage_paths import get_upload_root


logger = logging.getLogger(__name__)

AVATAR_MAX_BYTES = 2 * 1024 * 1024
AVATAR_CONTENT_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
}

@dataclass(slots=True)
class StoredAvatar:
    avatar_url: str
    storage_key: str
    content_type: str
    size: int


async def save_avatar_upload(
    *,
    file: UploadFile,
    owner_type: str,
    owner_id: int,
) -> StoredAvatar:
    content_type = (file.content_type or "").lower().strip()
    if content_type and content_type not in AVATAR_CONTENT_TYPES:
        raise ValidationError("头像仅支持 jpg、png、webp 或 gif", code="INVALID_AVATAR_TYPE")

    content = await _read_limited_file(file, max_bytes=AVATAR_MAX_BYTES)
    detected = _detect_image_type(content)
    if detected is None:
        raise ValidationError("头像文件格式无效", code="INVALID_AVATAR_TYPE")

    detected_content_type, extension = detected
    if content_type and content_type != detected_content_type:
        raise ValidationError("头像文件格式与 Content-Type 不一致", code="AVATAR_TYPE_MISMATCH")

    safe_owner_type = _normalize_owner_type(owner_type)
    directory = get_upload_root() / "avatars" / safe_owner_type / str(owner_id)
    filename = f"{uuid4().hex}{extension}"
    target = directory / filename
    await asyncio.to_thread(_write_avatar_file, directory, target, content)

    storage_key = f"avatars/{safe_owner_type}/{owner_id}/{filename}"
    return StoredAvatar(
        avatar_url=_public_upload_url(storage_key),
        storage_key=storage_key,
        content_type=detected_content_type,
        size=len(content),
    )


def delete_local_avatar(avatar_url: str | None) -> bool:
    target = _local_avatar_path_from_url(avatar_url)
    if target is None:
        return False

    try:
        if not target.is_file():
            return False
        target.unlink()
        return True
    except OSError:
        logger.warning("Failed to delete local avatar file: %s", target, exc_info=True)
        return False


def is_local_avatar_url(avatar_url: str | None) -> bool:
    return _local_avatar_path_from_url(avatar_url) is not None


async def _read_limited_file(file: UploadFile, *, max_bytes: int) -> bytes:
    if max_bytes <= 0:
        raise ValidationError("头像大小限制配置无效", code="INVALID_AVATAR_LIMIT")

    content = await file.read(max_bytes + 1)
    if not content:
        raise ValidationError("头像文件不能为空", code="EMPTY_AVATAR_FILE")
    if len(content) > max_bytes:
        raise ValidationError(f"头像文件不能超过 {_format_file_size(max_bytes)}", code="AVATAR_TOO_LARGE")
    return content


def _write_avatar_file(directory: Path, target: Path, content: bytes) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)


def _format_file_size(size: int) -> str:
    if size % (1024 * 1024) == 0:
        return f"{size // (1024 * 1024)}MB"
    if size % 1024 == 0:
        return f"{size // 1024}KB"
    return f"{size} bytes"


def _normalize_owner_type(value: str) -> str:
    if value in {"users", "characters"}:
        return value
    raise ValidationError("头像归属类型无效", code="INVALID_AVATAR_OWNER")


def _detect_image_type(content: bytes) -> tuple[str, str] | None:
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", ".jpg"
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", ".png"
    if content.startswith(b"GIF87a") or content.startswith(b"GIF89a"):
        return "image/gif", ".gif"
    if len(content) >= 12 and content.startswith(b"RIFF") and content[8:12] == b"WEBP":
        return "image/webp", ".webp"
    return None


def _public_upload_url(storage_key: str) -> str:
    return f"/uploads/{storage_key.lstrip('/')}"


def _local_avatar_path_from_url(avatar_url: str | None) -> Path | None:
    if not avatar_url:
        return None

    value = avatar_url.strip()
    if not value:
        return None

    parsed = urlparse(value)
    if parsed.scheme or parsed.netloc:
        return None

    normalized_path = unquote(value).replace("\\", "/")
    upload_prefix = "/uploads/"
    if not normalized_path.startswith(upload_prefix):
        return None

    storage_key = normalized_path.removeprefix(upload_prefix).lstrip("/")
    if not storage_key.startswith("avatars/"):
        return None

    root = get_upload_root().resolve()
    target = (root / storage_key).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        return None
    return target
