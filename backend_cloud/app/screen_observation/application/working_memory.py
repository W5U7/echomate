"""L1 屏幕工作记忆应用用例：轨迹格式化、工厂构造与前置语义去重。"""

from __future__ import annotations

from collections.abc import Sequence
import math
import re
from typing import Any

from app.screen_observation.contracts import ScreenWorkingMemoryNode, ScreenWorkingMemoryStore
from app.screen_observation.infrastructure.working_memory import (
    DEFAULT_WORKING_MEMORY_MAX_NODES,
    DEFAULT_WORKING_MEMORY_TTL_SECONDS,
    HybridScreenWorkingMemoryStore,
)


_TOKEN_RE = re.compile(r"[A-Za-z0-9_./:-]{2,}|[\u4e00-\u9fff]{2,}")
_SEMANTIC_DUPLICATE_JACCARD_THRESHOLD = 0.70


def create_screen_working_memory_store(
    *,
    redis_client: Any | None = None,
    max_nodes: int = DEFAULT_WORKING_MEMORY_MAX_NODES,
    ttl_seconds: int = DEFAULT_WORKING_MEMORY_TTL_SECONDS,
) -> ScreenWorkingMemoryStore:
    """创建 L1 屏幕工作记忆存储实例（无 Redis 时自动降级为有界 TTL-LRU）。"""
    return HybridScreenWorkingMemoryStore(
        redis_client=redis_client,
        max_nodes=max_nodes,
        ttl_seconds=ttl_seconds,
    )


def format_working_memory_lines(
    nodes: Sequence[ScreenWorkingMemoryNode],
    *,
    max_tokens: int = 250,
) -> tuple[str, ...]:
    """将最近 L1 工作流轨迹压缩为严格受控 Token 预算内的有序摘要行。"""
    if not nodes or max_tokens <= 0:
        return ()
    selected_reversed: list[str] = []
    used_tokens = 0
    for node in reversed(nodes):
        summary = " ".join(node.scene_summary.split()).strip()[:100]
        if not summary:
            continue
        tags = [node.app_category or "other", node.activity or "unknown"]
        if node.workstream_pattern and node.workstream_pattern != "unknown":
            tags.append(node.workstream_pattern)
        line = f"[{ '/'.join(tags) }] {summary} (action={node.action})"
        line_tokens = _estimate_tokens(line)
        if used_tokens + line_tokens > max_tokens and selected_reversed:
            break
        selected_reversed.append(line)
        used_tokens += line_tokens
    selected_reversed.reverse()
    return tuple(selected_reversed)


def recent_bubble_topic_tags(
    nodes: Sequence[ScreenWorkingMemoryNode],
    *,
    limit: int = 5,
) -> tuple[str, ...]:
    """提取最近已弹出气泡的 topic_tag，供前置去重黑表使用。"""
    tags: list[str] = []
    seen: set[str] = set()
    for node in reversed(nodes):
        if node.action != "bubble_comment":
            continue
        tag = (node.topic_tag or "").strip().lower()
        if not tag or tag in seen:
            continue
        seen.add(tag)
        tags.append(tag)
        if len(tags) >= limit:
            break
    return tuple(tags)


def is_semantic_topic_duplicate(
    *,
    topic_tag: str | None,
    scene_summary: str,
    visual_anchors: Sequence[str],
    recent_nodes: Sequence[ScreenWorkingMemoryNode],
    lookback_bubbles: int = 5,
) -> bool:
    """前置轻量语义去重：同话题标签或高场景重合且无新视觉锚点时返回 True。"""
    recent_bubbles = [
        node for node in reversed(recent_nodes) if node.action == "bubble_comment"
    ][: max(1, lookback_bubbles)]
    if not recent_bubbles:
        return False

    normalized_topic = (topic_tag or "").strip().lower()
    current_anchors = {anchor.strip().lower() for anchor in visual_anchors if anchor and anchor.strip()}
    current_tokens = _extract_semantic_shingles(scene_summary)

    for prev in recent_bubbles:
        prev_anchors = {a.strip().lower() for a in prev.visual_anchors if a and a.strip()}
        has_new_anchor = bool(current_anchors - prev_anchors)
        prev_topic = (prev.topic_tag or "").strip().lower()
        if normalized_topic and prev_topic and normalized_topic == prev_topic and not has_new_anchor:
            return True

        prev_tokens = _extract_semantic_shingles(prev.scene_summary)
        if current_tokens and prev_tokens:
            union = current_tokens | prev_tokens
            jaccard = len(current_tokens & prev_tokens) / len(union) if union else 0.0
            if jaccard >= _SEMANTIC_DUPLICATE_JACCARD_THRESHOLD and not has_new_anchor:
                return True
    return False


def _extract_semantic_shingles(text: str) -> set[str]:
    cleaned = " ".join(text.lower().split()).strip()
    if not cleaned:
        return set()
    shingles: set[str] = set()
    for token in _TOKEN_RE.findall(cleaned):
        if any("\u4e00" <= ch <= "\u9fff" for ch in token):
            if len(token) <= 2:
                shingles.add(token)
            else:
                for i in range(len(token) - 1):
                    shingles.add(token[i : i + 2])
        else:
            shingles.add(token)
    return shingles


def _estimate_tokens(text: str) -> int:
    cjk = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
    other = len(text) - cjk
    return cjk + math.ceil(other / 4)


__all__ = [
    "create_screen_working_memory_store",
    "format_working_memory_lines",
    "is_semantic_topic_duplicate",
    "recent_bubble_topic_tags",
]
