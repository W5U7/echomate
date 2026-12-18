"""屏幕观察模块的稳定数据与端口契约。"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol


class ScreenObservationUploadSource(Protocol):
    """不依赖 FastAPI 的截图上传最小接口。"""

    content_type: str | None

    async def read(self, size: int = -1) -> bytes:
        """读取至多指定大小的上传内容。"""
        ...


@dataclass(frozen=True, slots=True)
class ValidatedScreenImageBytes:
    """经过线程池安全解码验证的纯内存截图数据（生产环境零落盘）。"""

    content: bytes
    content_type: str
    extension: str
    size: int
    width: int
    height: int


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
