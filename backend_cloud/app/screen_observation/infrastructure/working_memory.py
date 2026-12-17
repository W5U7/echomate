"""L1 短期屏幕工作记忆存储：Redis 为主，无 Redis/故障时自动降级为有界 TTL-LRU。"""

from __future__ import annotations

from collections import OrderedDict
import json
import logging
from time import monotonic
from typing import Any

from app.screen_observation.contracts import ScreenWorkingMemoryNode


logger = logging.getLogger(__name__)

DEFAULT_WORKING_MEMORY_MAX_NODES = 12
DEFAULT_WORKING_MEMORY_TTL_SECONDS = 4 * 3600
DEFAULT_LOCAL_LRU_MAX_KEYS = 256


class HybridScreenWorkingMemoryStore:
    """支持 Redis 跨进程共享与进程内有界 TTL-LRU 自动降级的 L1 屏幕工作记忆。"""

    def __init__(
        self,
        *,
        redis_client: Any | None = None,
        max_nodes: int = DEFAULT_WORKING_MEMORY_MAX_NODES,
        ttl_seconds: int = DEFAULT_WORKING_MEMORY_TTL_SECONDS,
        max_local_keys: int = DEFAULT_LOCAL_LRU_MAX_KEYS,
    ) -> None:
        self._redis = redis_client
        self._max_nodes = max(1, int(max_nodes))
        self._ttl_seconds = max(60, int(ttl_seconds))
        self._max_local_keys = max(8, int(max_local_keys))
        self._local: OrderedDict[str, tuple[float, list[ScreenWorkingMemoryNode]]] = OrderedDict()

    @staticmethod
    def _key(user_id: int, character_id: int) -> str:
        return f"swm:{int(user_id)}:{int(character_id)}"

    async def list_nodes(
        self,
        *,
        user_id: int,
        character_id: int,
    ) -> list[ScreenWorkingMemoryNode]:
        key = self._key(user_id, character_id)
        if self._redis is not None:
            try:
                raw = await self._redis.get(key)
                if raw is None:
                    return []
                nodes = _deserialize_nodes(raw)[-self._max_nodes :]
                self._write_local(key, nodes)
                return nodes
            except Exception:
                logger.debug("screen_working_memory_redis_read_fallback key=%s", key)
        return self._read_local(key)

    async def append_node(
        self,
        *,
        user_id: int,
        character_id: int,
        node: ScreenWorkingMemoryNode,
    ) -> list[ScreenWorkingMemoryNode]:
        key = self._key(user_id, character_id)
        existing = await self.list_nodes(user_id=user_id, character_id=character_id)
        updated = [*existing, node][-self._max_nodes :]
        self._write_local(key, updated)

        if self._redis is not None:
            try:
                serialized = _serialize_nodes(updated)
                await self._redis.set(key, serialized, ex=self._ttl_seconds)
            except Exception:
                logger.debug("screen_working_memory_redis_write_fallback key=%s", key)
        return updated

    async def clear(
        self,
        *,
        user_id: int,
        character_id: int,
    ) -> None:
        key = self._key(user_id, character_id)
        self._local.pop(key, None)
        if self._redis is not None:
            try:
                await self._redis.delete(key)
            except Exception:
                logger.debug("screen_working_memory_redis_delete_fallback key=%s", key)

    def _read_local(self, key: str) -> list[ScreenWorkingMemoryNode]:
        now = monotonic()
        entry = self._local.get(key)
        if entry is None:
            return []
        expires_at, nodes = entry
        if expires_at <= now:
            self._local.pop(key, None)
            return []
        self._local.move_to_end(key)
        return list(nodes)

    def _write_local(self, key: str, nodes: list[ScreenWorkingMemoryNode]) -> None:
        now = monotonic()
        self._local[key] = (now + self._ttl_seconds, list(nodes))
        self._local.move_to_end(key)
        while len(self._local) > self._max_local_keys:
            self._local.popitem(last=False)


def _serialize_nodes(nodes: list[ScreenWorkingMemoryNode]) -> str:
    payload = [
        {
            "ts": item.ts,
            "observation_id": item.observation_id,
            "app_category": item.app_category,
            "activity": item.activity,
            "scene_summary": item.scene_summary,
            "topic_tag": item.topic_tag,
            "action": item.action,
            "workstream_pattern": item.workstream_pattern,
            "visual_anchors": list(item.visual_anchors),
        }
        for item in nodes
    ]
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def _deserialize_nodes(raw: object) -> list[ScreenWorkingMemoryNode]:
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", errors="ignore")
    if not isinstance(raw, str) or not raw.strip():
        return []
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if not isinstance(data, list):
        return []
    nodes: list[ScreenWorkingMemoryNode] = []
    for item in data:
        if not isinstance(item, dict):
            continue
        anchors_raw = item.get("visual_anchors")
        anchors = (
            tuple(str(a).strip()[:64] for a in anchors_raw if isinstance(a, str) and a.strip())
            if isinstance(anchors_raw, list)
            else ()
        )
        nodes.append(
            ScreenWorkingMemoryNode(
                ts=str(item.get("ts") or ""),
                observation_id=str(item.get("observation_id") or ""),
                app_category=str(item.get("app_category") or "other"),
                activity=str(item.get("activity") or "unknown"),
                scene_summary=str(item.get("scene_summary") or ""),
                topic_tag=str(item["topic_tag"]) if isinstance(item.get("topic_tag"), str) and item["topic_tag"].strip() else None,
                action=str(item.get("action") or "silent"),
                workstream_pattern=str(item.get("workstream_pattern") or "unknown"),
                visual_anchors=anchors,
            )
        )
    return nodes


__all__ = [
    "DEFAULT_LOCAL_LRU_MAX_KEYS",
    "DEFAULT_WORKING_MEMORY_MAX_NODES",
    "DEFAULT_WORKING_MEMORY_TTL_SECONDS",
    "HybridScreenWorkingMemoryStore",
]
