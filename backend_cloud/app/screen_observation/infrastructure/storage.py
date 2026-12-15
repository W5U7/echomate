"""屏幕截图私有文件存储实现。"""

from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path

from app.core.errors import NotFoundError, ValidationError
from app.core.storage_paths import get_screen_observation_root
from app.screen_observation.contracts import LoadedScreenObservation, StoredScreenObservation
from app.screen_observation.domain.image import detect_screen_observation_image_type
from app.screen_observation.infrastructure.metadata import (
    optional_metadata_positive_int,
    optional_metadata_str,
    parse_metadata_captured_at,
    parse_metadata_stored_at,
    read_screen_observation_metadata,
    require_metadata_positive_int,
    require_metadata_str,
    write_screen_observation_metadata,
)


class FileSystemScreenObservationStorage:
    """使用私有目录和 JSON sidecar 持久化屏幕截图。"""

    def get_root(self) -> Path:
        """返回不会被 `/uploads` 静态服务公开的截图私有目录。"""
        return get_screen_observation_root()

    def store(
        self,
        *,
        observation_id: str,
        user_id: int,
        character_id: int,
        content: bytes,
        extension: str,
        content_type: str,
        width: int,
        height: int,
        source_name: str,
        captured_at: datetime,
        stored_at: datetime,
    ) -> StoredScreenObservation:
        """先写图片再写元数据，失败时回滚两者。"""
        directory = self._observation_directory(user_id=user_id, character_id=character_id)
        directory.mkdir(parents=True, exist_ok=True)

        filename = f"{observation_id}{extension}"
        target = directory / filename
        storage_key = f"users/{user_id}/characters/{character_id}/{filename}"
        stored = StoredScreenObservation(
            observation_id=observation_id,
            storage_key=storage_key,
            file_url=_public_upload_url(storage_key),
            content_type=content_type,
            size=len(content),
            width=width,
            height=height,
            source_name=source_name,
            captured_at=captured_at,
            stored_at=stored_at,
        )
        metadata_path = target.with_suffix(".json")
        try:
            target.write_bytes(content)
            write_screen_observation_metadata(metadata_path, stored)
        except Exception:
            _delete_file_if_exists(target)
            _delete_file_if_exists(metadata_path)
            raise
        return stored

    def load(
        self,
        *,
        user_id: int,
        character_id: int,
        observation_id: str,
    ) -> LoadedScreenObservation:
        """按归属读取截图，并核对图片内容与 sidecar 元数据。"""
        safe_observation_id = _normalize_observation_id(observation_id)
        directory = self._observation_directory(user_id=user_id, character_id=character_id)

        for extension in (".jpg", ".png", ".webp"):
            path = directory / f"{safe_observation_id}{extension}"
            if not path.is_file():
                continue

            metadata = read_screen_observation_metadata(path.with_suffix(".json"))
            content = path.read_bytes()
            detected = detect_screen_observation_image_type(content)
            if detected is None:
                raise ValidationError("屏幕截图文件格式无效", code="INVALID_SCREEN_OBSERVATION_TYPE")

            content_type = detected[0]
            storage_key = f"users/{user_id}/characters/{character_id}/{path.name}"
            stored_observation_id = require_metadata_str(metadata, "observation_id")
            if stored_observation_id != safe_observation_id:
                raise ValidationError(
                    "屏幕观察元数据 ID 不匹配",
                    code="SCREEN_OBSERVATION_METADATA_INVALID",
                )
            stored_storage_key = require_metadata_str(metadata, "storage_key")
            if stored_storage_key != storage_key:
                raise ValidationError(
                    "屏幕观察元数据 storage_key 不匹配",
                    code="SCREEN_OBSERVATION_METADATA_INVALID",
                )
            stored_file_url = require_metadata_str(metadata, "file_url")
            expected_file_url = _public_upload_url(storage_key)
            if stored_file_url != expected_file_url:
                raise ValidationError(
                    "屏幕观察元数据 file_url 不匹配",
                    code="SCREEN_OBSERVATION_METADATA_INVALID",
                )
            stored_content_type = require_metadata_str(metadata, "content_type")
            if stored_content_type != content_type:
                raise ValidationError(
                    "屏幕观察元数据 content_type 不匹配",
                    code="SCREEN_OBSERVATION_METADATA_INVALID",
                )
            stored_size = require_metadata_positive_int(metadata, "size")
            if stored_size != len(content):
                raise ValidationError(
                    "屏幕观察元数据 size 不匹配",
                    code="SCREEN_OBSERVATION_METADATA_INVALID",
                )

            return LoadedScreenObservation(
                observation_id=safe_observation_id,
                storage_key=stored_storage_key,
                file_url=stored_file_url,
                content_type=stored_content_type,
                size=stored_size,
                width=optional_metadata_positive_int(metadata, "width"),
                height=optional_metadata_positive_int(metadata, "height"),
                source_name=optional_metadata_str(metadata, "source_name"),
                captured_at=parse_metadata_captured_at(metadata.get("captured_at")),
                stored_at=parse_metadata_stored_at(metadata.get("stored_at")),
                path=path,
                content=content,
            )

        raise NotFoundError("屏幕观察不存在", code="SCREEN_OBSERVATION_NOT_FOUND")

    def delete(self, *, user_id: int, character_id: int, observation_id: str) -> bool:
        """删除一张私有截图和同名元数据。"""
        safe_observation_id = _normalize_observation_id(observation_id)
        directory = self._observation_directory(user_id=user_id, character_id=character_id)
        deleted = False
        for extension in (".jpg", ".png", ".webp", ".json"):
            path = directory / f"{safe_observation_id}{extension}"
            if path.is_file():
                path.unlink(missing_ok=True)
                deleted = True
        return deleted

    def _observation_directory(self, *, user_id: int, character_id: int) -> Path:
        if user_id <= 0 or character_id <= 0:
            raise ValidationError("屏幕观察归属无效", code="SCREEN_OBSERVATION_OWNER_INVALID")
        return self.get_root() / "users" / str(user_id) / "characters" / str(character_id)


def _normalize_observation_id(value: str) -> str:
    normalized = value.strip().lower()
    if not re.fullmatch(r"[0-9a-f]{32}", normalized):
        raise ValidationError("屏幕观察 ID 无效", code="INVALID_SCREEN_OBSERVATION_ID")
    return normalized


def _public_upload_url(storage_key: str) -> str:
    observation_id = Path(storage_key).stem
    return f"/api/debug/screen-observations/{observation_id}/image"


def _delete_file_if_exists(path: Path) -> None:
    if path.exists():
        path.unlink(missing_ok=True)
