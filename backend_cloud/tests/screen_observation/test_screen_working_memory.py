"""L1 屏幕工作记忆（Redis 主存储 + 无 Redis 有界 TTL-LRU 回退）与语义去重单测。"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app.prompting.token_counter import estimate_text_tokens
from app.screen_observation.infrastructure import working_memory as wm_infra
from app.screen_observation.infrastructure.working_memory import HybridScreenWorkingMemoryStore
from app.screen_observation.public import (
    ScreenWorkingMemoryNode,
    create_screen_working_memory_store,
    format_working_memory_lines,
    is_semantic_topic_duplicate,
    recent_bubble_topic_tags,
)


class _FakeRedis:
    def __init__(self, *, fail: bool = False) -> None:
        self.fail = fail
        self.values: dict[str, str] = {}
        self.ttls: dict[str, int] = {}

    async def get(self, key: str) -> str | None:
        if self.fail:
            raise ConnectionError("redis unavailable")
        return self.values.get(key)

    async def set(self, key: str, value: str, *, ex: int | None = None) -> bool:
        if self.fail:
            raise ConnectionError("redis unavailable")
        self.values[key] = value
        if ex is not None:
            self.ttls[key] = ex
        return True

    async def delete(self, key: str) -> int:
        if self.fail:
            raise ConnectionError("redis unavailable")
        return 1 if self.values.pop(key, None) is not None else 0


def _make_node(
    idx: int,
    *,
    action: str = "silent",
    topic_tag: str | None = None,
    summary: str | None = None,
    anchors: tuple[str, ...] = (),
) -> ScreenWorkingMemoryNode:
    ts = (datetime(2026, 5, 24, 10, 0, tzinfo=timezone.utc) + timedelta(minutes=idx)).isoformat()
    return ScreenWorkingMemoryNode(
        ts=ts,
        observation_id=f"obs_{idx}",
        app_category="ide_coding",
        activity="coding",
        scene_summary=summary or f"正在 VS Code 中排查第 {idx} 步异步超时",
        topic_tag=topic_tag or f"topic_{idx}",
        action=action,
        workstream_pattern="stuck_loop" if idx >= 2 else "deep_focus",
        visual_anchors=anchors,
    )


async def test_working_memory_no_redis_bounded_lru_and_three_frame_continuity(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now_box = [1000.0]
    monkeypatch.setattr(wm_infra, "monotonic", lambda: now_box[0])
    store = HybridScreenWorkingMemoryStore(
        redis_client=None,
        max_nodes=12,
        ttl_seconds=14400,
        max_local_keys=8,
    )

    # 无论 silent / react_only / bubble_comment 均串联 3 帧工作流
    await store.append_node(user_id=1, character_id=10, node=_make_node(1, action="silent"))
    await store.append_node(user_id=1, character_id=10, node=_make_node(2, action="react_only"))
    await store.append_node(user_id=1, character_id=10, node=_make_node(3, action="bubble_comment"))

    nodes = await store.list_nodes(user_id=1, character_id=10)
    assert [n.observation_id for n in nodes] == ["obs_1", "obs_2", "obs_3"]
    assert [n.action for n in nodes] == ["silent", "react_only", "bubble_comment"]

    # 超出 12 节点上限时严格截断保留最新 12 条
    for idx in range(4, 17):
        await store.append_node(user_id=1, character_id=10, node=_make_node(idx))
    capped = await store.list_nodes(user_id=1, character_id=10)
    assert len(capped) == 12
    assert capped[0].observation_id == "obs_5"
    assert capped[-1].observation_id == "obs_16"

    # 有界 LRU 键淘汰：写入 8 个其他会话键后淘汰最旧未访问键 (1, 10)
    for cid in range(20, 28):
        await store.append_node(user_id=1, character_id=cid, node=_make_node(1))
    assert await store.list_nodes(user_id=1, character_id=10) == []
    assert len(await store.list_nodes(user_id=1, character_id=27)) == 1

    # 4 小时 TTL 过期自动销毁
    now_box[0] += 14401.0
    assert await store.list_nodes(user_id=1, character_id=27) == []


async def test_working_memory_redis_primary_and_automatic_fallback_on_redis_error() -> None:
    fake_redis = _FakeRedis(fail=False)
    store = create_screen_working_memory_store(redis_client=fake_redis)

    await store.append_node(user_id=2, character_id=5, node=_make_node(1, action="bubble_comment"))
    await store.append_node(user_id=2, character_id=5, node=_make_node(2, action="react_only"))

    assert fake_redis.ttls["swm:2:5"] == 14400
    nodes = await store.list_nodes(user_id=2, character_id=5)
    assert [n.observation_id for n in nodes] == ["obs_1", "obs_2"]

    # Redis 瞬时故障时无缝回退到本地有界缓存，不抛出异常
    fake_redis.fail = True
    await store.append_node(user_id=2, character_id=5, node=_make_node(3, action="silent"))
    fallback_nodes = await store.list_nodes(user_id=2, character_id=5)
    assert [n.observation_id for n in fallback_nodes] == ["obs_1", "obs_2", "obs_3"]

    await store.clear(user_id=2, character_id=5)
    assert await store.list_nodes(user_id=2, character_id=5) == []


def test_working_memory_formatting_budget_and_semantic_topic_dedup() -> None:
    nodes = [
        _make_node(
            i,
            action="bubble_comment" if i % 2 == 0 else "silent",
            topic_tag="debug_ts2345" if i == 10 else f"topic_{i}",
            summary="在 VS Code 中排查 TypeScript 类型报错 TS2345 空值判断问题 " * 3,
            anchors=("TS2345", "string | null"),
        )
        for i in range(1, 13)
    ]
    formatted = format_working_memory_lines(nodes, max_tokens=250)
    assert formatted
    assert estimate_text_tokens("\n".join(formatted)) <= 250

    recent_tags = recent_bubble_topic_tags(nodes, limit=5)
    assert len(recent_tags) == 5
    assert "debug_ts2345" in recent_tags

    # 同 topic_tag 冷却命中去重
    assert is_semantic_topic_duplicate(
        topic_tag="debug_ts2345",
        scene_summary="换个说法继续看 TS2345",
        visual_anchors=["TS2345"],
        recent_nodes=nodes,
    )

    # 不同 topic_tag 但高重合度且无新 visual_anchors -> 命中语义去重
    bubble_history = [
        _make_node(
            1,
            action="bubble_comment",
            topic_tag="old_ts_bug",
            summary="VS Code TypeScript TS2345 null check error",
            anchors=("TS2345",),
        )
    ]
    assert is_semantic_topic_duplicate(
        topic_tag="renamed_ts_bug",
        scene_summary="VS Code TypeScript TS2345 null check error",
        visual_anchors=["TS2345"],
        recent_nodes=bubble_history,
    )

    # 出现新的 visual_anchors 进展 -> 允许发言，不误去重
    assert not is_semantic_topic_duplicate(
        topic_tag="renamed_ts_bug",
        scene_summary="VS Code TypeScript TS2345 null check error",
        visual_anchors=["TS2345", "all 42 tests passed"],
        recent_nodes=bubble_history,
    )
