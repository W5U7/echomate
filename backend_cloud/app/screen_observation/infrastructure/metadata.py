"""屏幕截图 sidecar JSON 的编解码与字段校验。"""

from __future__ import annotations

import json
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path

from app.core.errors import ValidationError
from app.screen_observation.contracts import StoredScreenObservation


def write_screen_observation_metadata(path: Path, stored: StoredScreenObservation) -> None:
    """将截图元数据写入同名 JSON 文件。"""
    payload = asdict(stored)
    payload["captured_at"] = stored.captured_at.isoformat()
    payload["stored_at"] = stored.stored_at.isoformat()
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def read_screen_observation_metadata(path: Path) -> dict[str, object]:
    """读取并校验截图元数据 JSON 的根结构。"""
    if not path.is_file():
        raise ValidationError("屏幕观察元数据缺失", code="SCREEN_OBSERVATION_METADATA_MISSING")
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise ValidationError("屏幕观察元数据读取失败", code="SCREEN_OBSERVATION_METADATA_INVALID") from exc
    except json.JSONDecodeError as exc:
        raise ValidationError("屏幕观察元数据不是合法 JSON", code="SCREEN_OBSERVATION_METADATA_INVALID") from exc
    if not isinstance(payload, dict):
        raise ValidationError("屏幕观察元数据必须是 JSON object", code="SCREEN_OBSERVATION_METADATA_INVALID")
    return payload


def parse_metadata_captured_at(value: object) -> datetime:
    """从截图元数据解析采集时间。"""
    if isinstance(value, str) and value:
        try:
            return _as_aware_utc(datetime.fromisoformat(value))
        except ValueError:
            raise ValidationError(
                "屏幕观察元数据 captured_at 无效",
                code="SCREEN_OBSERVATION_METADATA_INVALID",
            )
    raise ValidationError("屏幕观察元数据 captured_at 缺失", code="SCREEN_OBSERVATION_METADATA_INVALID")


def parse_metadata_stored_at(value: object) -> datetime:
    """从截图元数据解析服务端存储时间。"""
    if isinstance(value, str) and value:
        try:
            return _as_aware_utc(datetime.fromisoformat(value))
        except ValueError:
            raise ValidationError(
                "屏幕观察元数据 stored_at 无效",
                code="SCREEN_OBSERVATION_METADATA_INVALID",
            )
    raise ValidationError("屏幕观察元数据 stored_at 缺失", code="SCREEN_OBSERVATION_METADATA_INVALID")


def require_metadata_str(metadata: dict[str, object], field_name: str) -> str:
    """读取必填字符串字段。"""
    value = metadata.get(field_name)
    if not isinstance(value, str) or not value.strip():
        raise ValidationError(
            f"屏幕观察元数据 {field_name} 缺失",
            code="SCREEN_OBSERVATION_METADATA_INVALID",
        )
    return value


def optional_metadata_str(metadata: dict[str, object], field_name: str) -> str | None:
    """读取可选字符串字段。"""
    value = metadata.get(field_name)
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValidationError(
            f"屏幕观察元数据 {field_name} 类型无效",
            code="SCREEN_OBSERVATION_METADATA_INVALID",
        )
    normalized = value.strip()
    if not normalized:
        return None
    if len(normalized) > 120:
        raise ValidationError(
            f"屏幕观察元数据 {field_name} 过长",
            code="SCREEN_OBSERVATION_METADATA_INVALID",
        )
    return normalized


def require_metadata_positive_int(metadata: dict[str, object], field_name: str) -> int:
    """读取必填正整数字段。"""
    value = metadata.get(field_name)
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise ValidationError(
            f"屏幕观察元数据 {field_name} 无效",
            code="SCREEN_OBSERVATION_METADATA_INVALID",
        )
    return value


def optional_metadata_positive_int(metadata: dict[str, object], field_name: str) -> int | None:
    """读取可选正整数字段。"""
    value = metadata.get(field_name)
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        raise ValidationError(
            f"屏幕观察元数据 {field_name} 无效",
            code="SCREEN_OBSERVATION_METADATA_INVALID",
        )
    return value


def _as_aware_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)
