"""屏幕观察模块的稳定数据与端口契约。"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Protocol


class ScreenObservationDebugSource(Protocol):
    """可持久化为屏幕观察调试记录的最小只读视图。"""

    observation_id: str
    file_url: str
    content_type: str
    size: int
    width: int | None
    height: int | None
    source_name: str | None
    captured_at: datetime


class ScreenObservationUploadSource(Protocol):
    """不依赖 FastAPI 的截图上传最小接口。"""

    content_type: str | None

    async def read(self, size: int = -1) -> bytes:
        """读取至多指定大小的上传内容。"""
        ...


@dataclass(slots=True)
class StoredScreenObservation:
    observation_id: str
    storage_key: str
    file_url: str
    content_type: str
    size: int
    width: int | None
    height: int | None
    source_name: str | None
    captured_at: datetime
    stored_at: datetime


@dataclass(slots=True)
class LoadedScreenObservation:
    observation_id: str
    storage_key: str
    file_url: str
    content_type: str
    size: int
    width: int | None
    height: int | None
    source_name: str | None
    captured_at: datetime
    stored_at: datetime
    path: Path
    content: bytes = b""


@dataclass(frozen=True, slots=True)
class ScreenObservationImageState:
    available: bool
    file_url: str | None


@dataclass(frozen=True, slots=True)
class ValidatedScreenImageBytes:
    """经过线程池安全解码验证的纯内存截图数据（生产环境零落盘）。"""

    content: bytes
    content_type: str
    extension: str
    size: int
    width: int
    height: int


class ScreenObservationStorageGateway(Protocol):
    """截图应用用例所需的文件存储端口。"""

    def get_root(self) -> Path:
        """返回截图私有根目录。"""
        ...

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
        """持久化截图和同名元数据。"""
        ...

    def load(
        self,
        *,
        user_id: int,
        character_id: int,
        observation_id: str,
    ) -> LoadedScreenObservation:
        """读取并校验一张截图。"""
        ...

    def delete(self, *, user_id: int, character_id: int, observation_id: str) -> bool:
        """删除一张截图及其元数据。"""
        ...


@dataclass(frozen=True, slots=True)
class ScreenWorkingMemoryNode:
    """L1 短期屏幕工作记忆节点（仅存活于会话/4h TTL，不直接写入用户画像）。"""

    ts: str
    observation_id: str
    app_category: str
    activity: str
    scene_summary: str
    topic_tag: str | None = None
    action: str = "silent"
    workstream_pattern: str = "unknown"
    visual_anchors: tuple[str, ...] = ()


class ScreenWorkingMemoryStore(Protocol):
    """L1 屏幕工作记忆存储端口（Redis 为主 + 进程内有界 LRU 兜底）。"""

    async def list_nodes(
        self,
        *,
        user_id: int,
        character_id: int,
    ) -> list[ScreenWorkingMemoryNode]: ...

    async def append_node(
        self,
        *,
        user_id: int,
        character_id: int,
        node: ScreenWorkingMemoryNode,
    ) -> list[ScreenWorkingMemoryNode]: ...

    async def clear(
        self,
        *,
        user_id: int,
        character_id: int,
    ) -> None: ...
