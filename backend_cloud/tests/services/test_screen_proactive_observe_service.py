from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from fastapi import FastAPI

from app.api.dependencies import get_current_user
from app.api.v1 import live2d_proactive
from app.character_config.public import default_reply_strategy_for_persist
from app.character_runtime.service import (
    CharacterRuntimeService,
    ScreenProactiveRuntimeInput,
)
from app.core.errors import ValidationError
from app.crud.character import _apply_profile_update
from app.db.database import get_async_db
from app.llm_gateway.contracts import LLMImagePart
from app.llm_output.schemas import ScreenProactiveReply
from app.schemas.character_model import CharacterProfileUpsertRequest
from app.schemas.chat_model import Live2DProactiveFeedbackRequest
from app.services import screen_proactive_observe_service as observe_module
from app.services.screen_proactive_observe_service import ProactiveObserveExecutor
from tests.support.proactive_harness import (
    BytesUpload,
    FakeVLMClient,
    SpyBytesUpload,
    TrackingTxDb,
    make_webp_bytes,
    wire_proactive_observe_harness,
)


@pytest.mark.asyncio
async def test_proactive_observe_http_returns_202_immediately_and_completes_detached(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    reply = ScreenProactiveReply(
        action="bubble_comment",
        change_level="major",
        activity="coding",
        topic_tag="pytest_fix",
        app_category="ide",
        confidence=94,
        salience_score=86,
        scene_summary="正在跑测试且全部通过",
        visual_evidence="pytest 713 passed",
        bubble_text="哇，测试全部飘绿了，辛苦啦！",
        compact_text="测试全绿了，辛苦啦！",
        emotion="happy",
        micro_action="cheer",
    )
    allow_vlm_finish = asyncio.Event()
    llm_client = FakeVLMClient(reply, release_event=allow_vlm_finish)
    executor, publisher, state = wire_proactive_observe_harness(monkeypatch, llm_client=llm_client)
    monkeypatch.setattr(live2d_proactive, "proactive_observe_executor", executor)

    app = FastAPI()

    @app.middleware("http")
    async def attach_trace(request, call_next):  # type: ignore[no-untyped-def]
        request.state.trace_id = "trace-fast-202"
        return await call_next(request)

    app.include_router(live2d_proactive.router, prefix="/api")
    app.dependency_overrides[get_async_db] = lambda: TrackingTxDb()
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=2)
    image_bytes = make_webp_bytes()

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        response = await client.post(
            "/api/aichat/conversations/by-character/3/live2d/proactive-observe",
            files={"current_image": ("current.webp", image_bytes, "image/webp")},
            data={
                "candidate_id": "cand-fast-202",
                "source_name": "VS Code - test.py",
                "app_name": "Code.exe",
                "width": "320",
                "height": "180",
                "local_diff_json": json.dumps(
                    {
                        "dhashFingerprint": "f" * 64,
                        "changedPixelRatio": 0.42,
                        "maxBlockChangedRatio": 0.68,
                        "localChangeLevel": "candidate_major",
                        "localSuppressedCount": 5,
                    }
                ),
            },
        )

    # 客户端立即关闭 HTTP 连接且 VLM 尚未放行时，202 快返已落袋
    assert response.status_code == 202
    assert not allow_vlm_finish.is_set()
    assert publisher.events == []
    body = response.json()
    assert body["data"]["status"] == "accepted"
    assert body["data"]["observation_id"]

    # 放行慢速 VLM，验证服务端脱离 HTTP 生命周期继续完成提交与 SSE 投递
    allow_vlm_finish.set()
    await executor.wait_for_idle(timeout_seconds=5.0)
    assert [name for _, name, _ in publisher.events] == ["reply_chunk", "reply_done"]
    assert publisher.events[0][2]["compact_text"] == "测试全绿了，辛苦啦！"
    assert "visual_evidence" not in publisher.events[0][2]
    assert state["profile"].proactive_policy_state["daily_bubble_used"] == 1  # type: ignore[attr-defined]


@pytest.mark.asyncio
async def test_production_env_zero_disk_writes_and_multiturn_dual_anchor_in_memory(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(observe_module.settings, "ENV", "production")

    def forbid_disk(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("production screen observation must never write or unlink disk images")

    monkeypatch.setattr(Path, "write_bytes", forbid_disk)
    monkeypatch.setattr(Path, "unlink", forbid_disk)
    monkeypatch.setattr(os, "unlink", forbid_disk)

    react_reply = ScreenProactiveReply(
        action="react_only",
        change_level="minor",
        activity="coding",
        topic_tag="refactoring",
        app_category="ide",
        confidence=88,
        salience_score=55,
        scene_summary="专注修改代码",
        visual_evidence="编辑器左侧树切换文件",
        bubble_text=None,
        compact_text=None,
        emotion="calm",
        micro_action="peek",
    )
    llm_client = FakeVLMClient(react_reply)
    executor, publisher, state = wire_proactive_observe_harness(monkeypatch, llm_client=llm_client)

    # Turn 1: 单图观察
    first = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-prod-1",
        current_image=BytesUpload(make_webp_bytes((10, 20, 30))),
        candidate_id="cand-prod-1",
        source_name="Secret Window Title",
        app_name="Code.exe",
        width=320,
        height=180,
    )
    assert first.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    # react_only 不扣减每日气泡预算，且发 pet_reaction，不写任何调试表/磁盘文件
    assert state["profile"].proactive_policy_state["daily_bubble_used"] == 0  # type: ignore[attr-defined]
    assert [name for _, name, _ in publisher.events] == ["pet_reaction"]

    # 立刻发起 Turn 2 触发统一冷却保护
    throttled = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-prod-cool",
        current_image=BytesUpload(make_webp_bytes((80, 90, 100))),
        candidate_id="cand-prod-cool",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert throttled.status == "skipped_cooldown"
    assert throttled.skip_reason == "frequency_cooldown"

    # 模拟冷却窗口过后，Turn 2 携带内存 anchor_image 实现真 dual 对比且仍为 0 落盘
    state["profile"].proactive_policy_state["last_screen_triggered_at"] = (  # type: ignore[attr-defined]
        datetime.now(timezone.utc) - timedelta(minutes=20)
    ).isoformat()
    second = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-prod-2",
        current_image=BytesUpload(make_webp_bytes((120, 140, 160))),
        anchor_image=BytesUpload(make_webp_bytes((10, 20, 30))),
        candidate_id="cand-prod-2",
        source_name="VS Code",
        app_name="Code.exe",
        width=320,
        height=180,
    )
    assert second.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    # 确认 VLM 实际收到了 2 张图（low anchor + high current）
    second_user_msg = llm_client.calls[1]["messages"][1]  # type: ignore[index]
    image_parts = [part for part in second_user_msg.content if isinstance(part, LLMImagePart)]
    assert len(image_parts) == 2
    assert [part.detail for part in image_parts] == ["low", "high"]


@pytest.mark.asyncio
async def test_proactive_feedback_applies_aimd_backoff_and_positive_recovery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm_client = FakeVLMClient(
        ScreenProactiveReply(
            action="silent",
            change_level="unchanged",
            activity="idle",
            confidence=70,
            scene_summary="无变化",
        )
    )
    executor, _, state = wire_proactive_observe_harness(monkeypatch, llm_client=llm_client)
    db = TrackingTxDb()

    # 1st ignore: 600s -> 1200s (2x)
    r1 = await executor.record_proactive_feedback(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int-1",
            signal_type="bubble_ignored",
            topic_tag="coding",
        ),
    )
    assert r1.consecutive_ignores == 1
    assert r1.effective_interval_seconds == 1200

    # 2nd dismiss: 600s -> 2400s (4x)
    r2 = await executor.record_proactive_feedback(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int-2",
            signal_type="bubble_dismiss",
            topic_tag="coding",
        ),
    )
    assert r2.consecutive_ignores == 2
    assert r2.effective_interval_seconds == 2400
    assert state["profile"].proactive_policy_state["topic_affinity"]["coding"] < 0  # type: ignore[attr-defined]

    # Positive bubble_reply resets consecutive_ignores and restores base interval
    r3 = await executor.record_proactive_feedback(
        db=db,  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int-3",
            signal_type="bubble_reply",
            topic_tag="coding",
        ),
    )
    assert r3.consecutive_ignores == 0
    assert r3.effective_interval_seconds == 600


@pytest.mark.asyncio
async def test_character_runtime_observe_screen_downgrades_bubble_when_daily_budget_exhausted() -> None:
    llm_client = FakeVLMClient(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="major",
            activity="coding",
            confidence=90,
            scene_summary="正在调试",
            bubble_text="这条气泡应该被预算降级",
            compact_text="应该被降级",
            emotion="calm",
            micro_action="nod",
        )
    )
    runtime_service = CharacterRuntimeService(llm_client=llm_client)

    result = await runtime_service.observe_screen(
        ScreenProactiveRuntimeInput(
            user_id=2,
            character_id=3,
            conversation_id=41,
            trace_id="trace-budget",
            observation_id="obs-budget",
            current_image_data_url="data:image/webp;base64," + ("A" * 120),
            character_name="星见",
            daily_bubble_budget_exhausted=True,
        )
    )

    assert result.reply.action == "react_only"
    assert result.reply.skip_reason == "daily_bubble_budget_exhausted"
    assert result.reply.bubble_text is None
    dumped_report = json.dumps(result.prompt_report.prompt_messages, ensure_ascii=False)
    assert "A" * 120 not in dumped_report
    assert "image_summary" in dumped_report


@pytest.mark.asyncio
async def test_accept_proactive_observe_enforces_quiet_hours_and_crud_preserves_omitted_quiet_hours(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    strategy = default_reply_strategy_for_persist()
    strategy["live2d"]["quiet_hours"] = {
        "enabled": True,
        "start_hour": 0,
        "end_hour": 23,
        "timezone_offset_minutes": 480,
    }
    profile = SimpleNamespace(reply_strategy=strategy, proactive_policy_state=None)

    patch_without_quiet = CharacterProfileUpsertRequest.model_validate(
        {
            "reply_strategy": {
                "merge": {"window_seconds": 8},
                "chunk_timing": {
                    "seconds_per_char": 0.2,
                    "min_delay_seconds": 0.2,
                    "max_delay_seconds": 3.0,
                },
                "live2d": {
                    "model_id": "default",
                    "proactive_frequency": {
                        "mode": "medium",
                        "interval_minutes": 30,
                        "probability": 80,
                    },
                    "proactive_screen_observation": {"enabled": True},
                },
            }
        }
    )
    _apply_profile_update(profile, patch_without_quiet)  # type: ignore[arg-type]
    assert profile.reply_strategy["live2d"]["quiet_hours"]["enabled"] is True
    assert profile.reply_strategy["live2d"]["quiet_hours"]["start_hour"] == 0
    assert profile.reply_strategy["live2d"]["quiet_hours"]["end_hour"] == 23

    async def fake_get_owned_character(*, db, user_id, character_id):  # type: ignore[no-untyped-def]
        return SimpleNamespace(id=character_id, user_id=user_id, name="星见")

    async def fake_get_profile(*, db, character_id):  # type: ignore[no-untyped-def]
        return profile

    monkeypatch.setattr(observe_module, "get_owned_character", fake_get_owned_character)
    monkeypatch.setattr(observe_module, "get_profile_by_character_id", fake_get_profile)
    monkeypatch.setattr(
        observe_module.Live2DProactiveDecider,
        "remaining_quiet_hours_seconds",
        staticmethod(lambda **_kwargs: 1800),
    )

    executor = ProactiveObserveExecutor()
    response = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-quiet-v2",
        source_name="Display 1",
        current_image=BytesUpload(make_webp_bytes()),
    )

    assert response.status == "skipped_cooldown"
    assert response.skip_reason == "quiet_hours"
    assert response.retry_after_seconds == 1800
    assert response.next_check_after_seconds == 1800


@pytest.mark.asyncio
async def test_accept_proactive_observe_skips_image_decode_and_keeps_kv_cache_stable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mem_calls: list[object] = []
    silent = ScreenProactiveReply(
        action="silent", change_level="unchanged", activity="coding", confidence=70, scene_summary="画面静止"
    )
    llm_client = FakeVLMClient(silent)
    executor, _, state = wire_proactive_observe_harness(monkeypatch, llm_client=llm_client)
    executor.configure(
        memory_capture_dispatcher=SimpleNamespace(dispatch_turn=lambda **kw: mem_calls.append(kw))
    )

    # 1) 被门禁拦截时 0 字节读图 / 0 解码
    state["chat_active"][0] = True  # type: ignore[index]
    cur_spy, anc_spy = SpyBytesUpload(make_webp_bytes()), SpyBytesUpload(make_webp_bytes())
    gated = await executor.accept_proactive_observe(
        db=TrackingTxDb(), user_id=2, character_id=3, trace_id="trace-gated",  # type: ignore[arg-type]
        current_image=cur_spy, anchor_image=anc_spy, candidate_id="cand-gated",
        source_name="VS Code", width=320, height=180,
    )
    assert (gated.status, gated.skip_reason, cur_spy.read_calls, anc_spy.read_calls) == (
        "skipped_cooldown", "chat_active_suppressed", 0, 0
    )
    state["chat_active"][0] = False  # type: ignore[index]

    # 2) silent + unchanged（默认 confidence=70）不派发后台 DeepSeek 记忆抽取
    r1 = await executor.accept_proactive_observe(
        db=TrackingTxDb(), user_id=2, character_id=3, trace_id="trace-kv-1",  # type: ignore[arg-type]
        current_image=BytesUpload(make_webp_bytes((10, 20, 30))), candidate_id="cand-kv-1",
        source_name="VS Code - a.py", app_name="Code.exe",
        width=320, height=180,
    )
    assert r1.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)
    assert mem_calls == []

    # 3) bubble_comment：system 前缀字节稳定、动态上下文位于 user、派发记忆且单气泡 timing=None
    state["profile"].proactive_policy_state["last_screen_triggered_at"] = (  # type: ignore[attr-defined]
        datetime.now(timezone.utc) - timedelta(minutes=20)
    ).isoformat()
    llm_client.reply = ScreenProactiveReply(
        action="bubble_comment", change_level="major", activity="coding", topic_tag="bug_fixed",
        app_category="ide", confidence=90, scene_summary="测试全部通过", visual_evidence="pytest passed",
        bubble_text="测试全绿了，真棒！", compact_text="测试全绿了！", emotion="happy", micro_action="cheer",
    )
    r2 = await executor.accept_proactive_observe(
        db=TrackingTxDb(), user_id=2, character_id=3, trace_id="trace-kv-2",  # type: ignore[arg-type]
        current_image=BytesUpload(make_webp_bytes((50, 60, 70))), candidate_id="cand-kv-2",
        source_name="VS Code - b.py", app_name="Code.exe",
        width=320, height=180,
    )
    assert r2.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    sys1, sys2 = llm_client.calls[0]["messages"][0].content, llm_client.calls[1]["messages"][0].content  # type: ignore[index]
    user2 = "\n".join(getattr(p, "text", "") for p in llm_client.calls[1]["messages"][1].content)  # type: ignore[index]
    assert sys1 == sys2 and "工作记忆轨迹" not in sys2 and "工作记忆轨迹" in user2
    assert len(mem_calls) == 1
    assert state["sent_plans"][0]["plan"].timing is None  # type: ignore[index]


@pytest.mark.asyncio
async def test_accept_proactive_observe_rejects_when_screen_observation_disabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm_client = FakeVLMClient(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="major",
            activity="coding",
            confidence=90,
            scene_summary="写代码",
            bubble_text="不应该被发送",
            compact_text="不应发送",
        )
    )
    executor, _, state = wire_proactive_observe_harness(
        monkeypatch,
        llm_client=llm_client,
        screen_observation_enabled=False,
    )

    cur_spy = SpyBytesUpload(make_webp_bytes())
    anc_spy = SpyBytesUpload(make_webp_bytes())
    disabled_res = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-screen-disabled",
        current_image=cur_spy,
        anchor_image=anc_spy,
        candidate_id="cand-screen-disabled",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert disabled_res.status == "skipped_cooldown"
    assert disabled_res.skip_reason == "screen_observation_disabled"
    assert cur_spy.read_calls == 0
    assert anc_spy.read_calls == 0
    assert llm_client.calls == []

    # Missing profile fails fast with ValidationError before any image decode or VLM invocation
    state["profile"] = None
    cur_spy_no_profile = SpyBytesUpload(make_webp_bytes())
    with pytest.raises(ValidationError) as exc_info:
        await executor.accept_proactive_observe(
            db=TrackingTxDb(),  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
            trace_id="trace-no-profile",
            current_image=cur_spy_no_profile,
            candidate_id="cand-no-profile",
            source_name="VS Code",
            width=320,
            height=180,
        )
    assert exc_info.value.code == "INVALID_CHARACTER_RUNTIME_CONFIG"
    assert cur_spy_no_profile.read_calls == 0
    assert llm_client.calls == []


@pytest.mark.asyncio
async def test_execute_job_suppresses_output_if_screen_observation_disabled_inflight(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    release = asyncio.Event()
    llm_client = FakeVLMClient(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="major",
            activity="coding",
            confidence=92,
            scene_summary="写代码",
            bubble_text="写得真认真！",
            compact_text="写得真认真！",
            emotion="happy",
            micro_action="cheer",
        ),
        release_event=release,
    )
    mem_calls: list[object] = []
    executor, publisher, state = wire_proactive_observe_harness(
        monkeypatch,
        llm_client=llm_client,
        screen_observation_enabled=True,
    )
    executor.configure(
        memory_capture_dispatcher=SimpleNamespace(dispatch_turn=lambda **kw: mem_calls.append(kw))
    )

    accepted = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-inflight-disable",
        current_image=BytesUpload(make_webp_bytes()),
        candidate_id="cand-inflight-disable",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert accepted.status == "accepted"

    state["profile"].reply_strategy["live2d"]["proactive_screen_observation"]["enabled"] = False  # type: ignore[index,attr-defined]
    release.set()
    await executor.wait_for_idle(timeout_seconds=5.0)

    assert publisher.events == []
    assert state["sent_plans"] == []
    assert mem_calls == []
    assert state["profile"].proactive_policy_state == {}  # type: ignore[attr-defined]
    wm_nodes = await executor.working_memory_store.list_nodes(user_id=2, character_id=3)
    assert wm_nodes == []


@pytest.mark.asyncio
async def test_execute_job_skips_l1_and_l2_memory_when_disabled_inflight_even_on_silent_vlm_reply(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    release = asyncio.Event()
    llm_client = FakeVLMClient(
        ScreenProactiveReply(
            action="silent",
            change_level="major",
            activity="finance",
            confidence=95,
            scene_summary="打开网银页面",
            memory_draft="用户在查看网银余额",
            emotion="calm",
            micro_action="none",
        ),
        release_event=release,
    )
    mem_calls: list[object] = []
    executor, publisher, state = wire_proactive_observe_harness(
        monkeypatch,
        llm_client=llm_client,
        screen_observation_enabled=True,
    )
    executor.configure(
        memory_capture_dispatcher=SimpleNamespace(dispatch_turn=lambda **kw: mem_calls.append(kw))
    )

    accepted = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-inflight-disable-silent",
        current_image=BytesUpload(make_webp_bytes((15, 25, 35))),
        candidate_id="cand-inflight-disable-silent",
        source_name="Browser",
        width=320,
        height=180,
    )
    assert accepted.status == "accepted"

    state["profile"].reply_strategy["live2d"]["proactive_screen_observation"]["enabled"] = False  # type: ignore[index,attr-defined]
    release.set()
    await executor.wait_for_idle(timeout_seconds=5.0)

    assert publisher.events == []
    assert mem_calls == []
    assert state["profile"].proactive_policy_state == {}  # type: ignore[attr-defined]
    wm_nodes = await executor.working_memory_store.list_nodes(user_id=2, character_id=3)
    assert wm_nodes == []


@pytest.mark.asyncio
async def test_proactive_observe_commits_policy_and_reply_in_single_atomic_transaction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    reply = ScreenProactiveReply(
        action="bubble_comment",
        change_level="major",
        activity="coding",
        topic_tag="atomic_tx",
        app_category="ide",
        confidence=95,
        scene_summary="原子提交测试",
        visual_evidence="pytest ok",
        bubble_text="测试一次过啦！",
        compact_text="测试一次过啦！",
        emotion="happy",
        micro_action="cheer",
    )
    fail_flag = [False]
    llm_client = FakeVLMClient(reply)
    executor, publisher, state = wire_proactive_observe_harness(
        monkeypatch,
        llm_client=llm_client,
        stub_sender=False,
        fail_on_create_message_flag=fail_flag,
    )
    profile = state["profile"]
    created_dbs: list[TrackingTxDb] = state["created_dbs"]  # type: ignore[assignment]

    # 1. Happy path: bubble reply + proactive_policy_state commit together in exactly 1 commit
    res1 = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-atomic-ok",
        current_image=BytesUpload(make_webp_bytes()),
        candidate_id="cand-atomic-ok",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert res1.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    write_db_ok = created_dbs[-1]
    assert write_db_ok.commits == 1
    assert write_db_ok.rollbacks == 0
    assert write_db_ok.nested_enters == 1
    assert profile.proactive_policy_state["daily_bubble_used"] == 1  # type: ignore[attr-defined]
    assert [ev for _, ev, _ in publisher.events] == ["processing", "reply_chunk", "reply_done"]

    # 2. Failure path: if message persistence fails, entire write tx rolls back (0 commits, budget unchanged, no SSE)
    publisher.events.clear()
    llm_client.reply = ScreenProactiveReply(
        action="bubble_comment",
        change_level="major",
        activity="debugging",
        topic_tag="atomic_tx_rollback",
        app_category="terminal",
        confidence=95,
        scene_summary="数据库事务回滚校验",
        visual_evidence="traceback shown",
        bubble_text="这次落库失败时应该整笔回滚！",
        compact_text="落库失败整笔回滚！",
        emotion="calm",
        micro_action="peek",
    )
    profile.proactive_policy_state = {  # type: ignore[attr-defined]
        "daily_bubble_used": 1,
        "last_screen_triggered_at": (datetime.now(timezone.utc) - timedelta(minutes=20)).isoformat(),
    }
    fail_flag[0] = True
    res2 = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-atomic-fail",
        current_image=BytesUpload(make_webp_bytes((90, 80, 70))),
        candidate_id="cand-atomic-fail",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert res2.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    write_db_fail = created_dbs[-1]
    assert write_db_fail.commits == 0
    assert write_db_fail.rollbacks == 1
    assert profile.proactive_policy_state["daily_bubble_used"] == 1  # type: ignore[attr-defined]
    assert publisher.events == []


@pytest.mark.asyncio
async def test_proactive_observe_compresses_live2d_history_and_skips_report_when_trace_disabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(observe_module.settings, "DEBUG_LLM_TRACE", False)
    reply = ScreenProactiveReply(
        action="bubble_comment",
        change_level="major",
        activity="coding",
        topic_tag="compress_check",
        app_category="ide",
        confidence=92,
        scene_summary="写测试",
        visual_evidence="pytest",
        bubble_text="写测试辛苦啦！",
        compact_text="写测试辛苦啦！",
        emotion="happy",
        micro_action="cheer",
    )
    llm_client = FakeVLMClient(reply)
    executor, _, _ = wire_proactive_observe_harness(monkeypatch, llm_client=llm_client)
    compressed_calls: list[dict[str, object]] = []
    observed_reports: list[object] = []

    class _FakeCompressor:
        async def compress_if_needed_with_short_transactions(self, **kwargs: object) -> None:
            compressed_calls.append(kwargs)

    original_observe = executor._runtime_service.observe_screen  # type: ignore[union-attr]

    async def spy_observe(runtime_input: ScreenProactiveRuntimeInput, *, build_report: bool = True):
        res = await original_observe(runtime_input, build_report=build_report)
        observed_reports.append(res.prompt_report)
        return res

    monkeypatch.setattr(executor._runtime_service, "observe_screen", spy_observe)
    executor.configure(history_compressor=_FakeCompressor())  # type: ignore[arg-type]

    accepted = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-compress-obs",
        current_image=BytesUpload(make_webp_bytes()),
        candidate_id="cand-compress-obs",
        source_name="VS Code",
        width=320,
        height=180,
    )
    assert accepted.status == "accepted"
    await executor.wait_for_idle(timeout_seconds=5.0)

    assert observed_reports == [None]
    assert len(compressed_calls) == 1
    assert compressed_calls[0]["conversation_id"] == 41
    assert compressed_calls[0]["character_id"] == 3
    assert compressed_calls[0]["user_id"] == 2


@pytest.mark.asyncio
async def test_proactive_observe_propagates_character_model_id_to_vlm_system_prompt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    system_prompts: dict[str, str] = {}
    for model_id in ("pixel-cat", "pixel-dog", "pixel-slime"):
        reply = ScreenProactiveReply(
            action="react_only",
            change_level="minor",
            activity="coding",
            confidence=85,
            scene_summary="调试代码",
            emotion="calm",
            micro_action="peek",
        )
        llm_client = FakeVLMClient(reply)
        executor, _, state = wire_proactive_observe_harness(monkeypatch, llm_client=llm_client)
        state["profile"].reply_strategy["live2d"]["model_id"] = model_id  # type: ignore[index]

        accepted = await executor.accept_proactive_observe(
            db=TrackingTxDb(),  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
            trace_id=f"trace-species-{model_id}",
            current_image=BytesUpload(make_webp_bytes()),
            candidate_id=f"cand-species-{model_id}",
            source_name="VS Code",
            app_name="Code.exe",
            width=320,
            height=180,
        )
        assert accepted.status == "accepted"
        await executor.wait_for_idle(timeout_seconds=5.0)
        assert len(llm_client.calls) == 1
        system_prompts[model_id] = llm_client.calls[0]["messages"][0].content  # type: ignore[index]

    assert len(set(system_prompts.values())) == 3
    assert "像素小猫" in system_prompts["pixel-cat"]
    assert "像素小狗" in system_prompts["pixel-dog"]
    assert "像素史莱姆" in system_prompts["pixel-slime"]


@pytest.mark.asyncio
async def test_proactive_observe_and_text_trigger_share_identical_aimd_backoff_and_positive_recovery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.live2d_proactive.application import proactive_trigger as trigger_module
    from app.live2d_proactive.application.proactive_trigger import Live2DProactiveTriggerExecutor
    from app.live2d_proactive.domain.policies import Live2DProactiveDecider

    reply = ScreenProactiveReply(
        action="silent",
        change_level="unchanged",
        activity="coding",
        confidence=70,
        scene_summary="写代码",
    )
    observe_executor, _, state = wire_proactive_observe_harness(
        monkeypatch,
        llm_client=FakeVLMClient(reply),
    )
    profile = state["profile"]
    profile.reply_strategy["live2d"]["proactive_frequency"] = {  # type: ignore[index]
        "mode": "custom",
        "interval_minutes": 10,
        "probability": 100,
    }

    async def fake_assert_owned(**_kwargs: object) -> None:
        return None

    async def fake_get_profile(*, db: object, character_id: int, for_update: bool = False) -> object:
        return profile

    monkeypatch.setattr(trigger_module, "assert_character_owned", fake_assert_owned)
    monkeypatch.setattr(trigger_module, "get_profile_by_character_id", fake_get_profile)
    text_executor = Live2DProactiveTriggerExecutor(decider=Live2DProactiveDecider())

    # 1. Report N=3 negative feedback signals through record_proactive_feedback -> base(600s) * 2^3 = 4800s
    for idx, signal in enumerate(("bubble_ignored", "bubble_dismiss", "bubble_ignored")):
        resp = await observe_executor.record_proactive_feedback(
            db=TrackingTxDb(),  # type: ignore[arg-type]
            user_id=2,
            character_id=3,
            payload=Live2DProactiveFeedbackRequest(
                interaction_id=f"int_neg_{idx}",
                signal_type=signal,
                topic_tag="coding",
            ),
        )
    assert resp.consecutive_ignores == 3
    assert resp.effective_interval_seconds == 4800

    # Simulate a proactive trigger 20 minutes ago (1200s): exceeds base 600s, within backed-off 4800s
    profile.proactive_policy_state["last_screen_triggered_at"] = (
        datetime.now(timezone.utc) - timedelta(seconds=1200)
    ).isoformat()

    screen_blocked = await observe_executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-aimd-screen-blocked",
        current_image=BytesUpload(make_webp_bytes()),
        candidate_id="cand-aimd-screen-blocked",
        source_name="VS Code",
        app_name="Code.exe",
        width=320,
        height=180,
    )
    text_blocked = await text_executor.trigger(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand-aimd-text-blocked",
        trigger_type="schedule",
        source="system_nudge",
    )

    assert screen_blocked.status == "skipped_cooldown"
    assert screen_blocked.skip_reason == "frequency_cooldown"
    assert text_blocked.status == "skipped"
    assert text_blocked.skip_reason == "frequency_cooldown"
    assert screen_blocked.retry_after_seconds is not None
    assert text_blocked.retry_after_seconds is not None
    # Both screen observation and timed text paths enforce the exact same 4800s backoff window
    assert abs(screen_blocked.retry_after_seconds - text_blocked.retry_after_seconds) <= 2
    assert screen_blocked.retry_after_seconds > 3500

    # 2. Positive feedback (bubble_positive) resets effective_interval_seconds to base 600s for both paths
    pos_resp = await observe_executor.record_proactive_feedback(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int_pos_1",
            signal_type="bubble_positive",
            topic_tag="coding",
        ),
    )
    assert pos_resp.consecutive_ignores == 0
    assert pos_resp.effective_interval_seconds == 600

    # At 1200s elapsed (> 600s base), screen observe accepts again immediately
    screen_recovered = await observe_executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        trace_id="trace-aimd-screen-ok",
        current_image=BytesUpload(make_webp_bytes()),
        candidate_id="cand-aimd-screen-ok",
        source_name="VS Code",
        app_name="Code.exe",
        width=320,
        height=180,
    )
    assert screen_recovered.status == "accepted"
    assert screen_recovered.next_check_after_seconds == 600
    await observe_executor.wait_for_idle(timeout_seconds=5.0)
