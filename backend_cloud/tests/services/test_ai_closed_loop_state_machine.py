"""用例 A / B / D 与语义去重端到端状态机回归测试。"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import pytest

from app.llm_output.schemas import ScreenProactiveReply
from app.schemas.chat_model import Live2DProactiveFeedbackRequest
from app.screen_observation.public import (
    ScreenWorkingMemoryNode,
    create_screen_working_memory_store,
)
from tests.support.proactive_harness import (
    BytesUpload,
    FakeVLMClient,
    TrackingTxDb,
    make_webp_bytes,
    wire_proactive_observe_harness,
)


async def test_use_case_a_unified_cooldown_chat_suppression_and_inflight_secondary_recheck(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    entered = asyncio.Event()
    release = asyncio.Event()
    chat_active_box = [False]
    llm = FakeVLMClient(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="major",
            activity="coding",
            app_category="ide_coding",
            topic_tag="debug_ts2345",
            workstream_pattern="stuck_loop",
            confidence=88,
            salience_score=84,
            scene_summary="正在 VS Code 排查 TS2345",
            visual_evidence="Problems 面板显示 TS2345",
            visual_anchors=["TS2345"],
            emotion="calm",
            micro_action="peek",
            bubble_text="那个 TS2345 像漏了空值判断哦",
            compact_text="TS2345 像漏了空值判断哦",
            memory_draft="CONTACT_USER 在 VS Code 中排查 TS2345",
        ),
        entered_event=entered,
        release_event=release,
    )
    executor, publisher, state = wire_proactive_observe_harness(
        monkeypatch,
        llm_client=llm,
        chat_active_flag=chat_active_box,
        publish_reply_sse=False,
    )

    # 步骤 2：180s 内主聊天活跃 -> 立即跳过，不触发 VLM
    chat_active_box[0] = True
    res_suppressed = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_chat_active",
        source_name="VS Code",
        app_name="VS Code",
        width=320,
        height=180,
        current_image=BytesUpload(make_webp_bytes()),
        anchor_image=None,
        local_diff_json=None,
        trace_id="trace_a_suppress",
    )
    assert res_suppressed.status == "skipped_cooldown"
    assert res_suppressed.skip_reason == "chat_active_suppressed"
    assert llm.calls == []

    # 步骤 3：VLM 在途并发主聊天竞态复核
    chat_active_box[0] = False
    res_inflight = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_inflight",
        source_name="VS Code",
        app_name="VS Code",
        width=320,
        height=180,
        current_image=BytesUpload(make_webp_bytes()),
        anchor_image=None,
        local_diff_json=None,
        trace_id="trace_a_inflight",
    )
    assert res_inflight.status == "accepted"
    await asyncio.wait_for(entered.wait(), timeout=2.0)

    # 模拟 VLM 推理期间用户在主聊天发了新消息
    chat_active_box[0] = True
    release.set()
    await executor.wait_for_idle()

    assert state["sent_plans"] == []
    assert publisher.events == []
    inflight_nodes = await state["working_memory"].list_nodes(user_id=2, character_id=3)  # type: ignore[attr-defined]
    assert inflight_nodes[-1].action == "silent"

    # 步骤 1：屏幕触发写入 last_screen_triggered_at 后，第 5 分钟再次请求命中 frequency_cooldown
    chat_active_box[0] = False
    five_min_ago = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
    state["profile"].proactive_policy_state = {  # type: ignore[attr-defined]
        "last_screen_triggered_at": five_min_ago,
        "effective_interval_seconds": 600,
    }
    res_cooldown = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_cooldown",
        source_name="VS Code",
        app_name="VS Code",
        width=320,
        height=180,
        current_image=BytesUpload(make_webp_bytes()),
        anchor_image=None,
        local_diff_json=None,
        trace_id="trace_a_cooldown",
    )
    assert res_cooldown.status == "skipped_cooldown"
    assert res_cooldown.skip_reason == "frequency_cooldown"
    assert res_cooldown.retry_after_seconds is not None
    assert 240 <= res_cooldown.retry_after_seconds <= 360


async def test_use_case_b_react_only_zero_bubble_zero_budget_and_emits_pet_reaction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm = FakeVLMClient(
        ScreenProactiveReply(
            action="react_only",
            change_level="minor",
            activity="coding",
            app_category="ide_coding",
            topic_tag="steady_flow",
            workstream_pattern="deep_focus",
            confidence=82,
            salience_score=45,
            scene_summary="正在平稳编码心流中",
            visual_evidence="编辑器连续切换函数定义",
            visual_anchors=["handleSubmit"],
            emotion="happy",
            micro_action="nod",
            bubble_text=None,
            compact_text=None,
            memory_draft="CONTACT_USER 处于平稳编码心流状态",
        )
    )
    executor, publisher, state = wire_proactive_observe_harness(
        monkeypatch, llm_client=llm, publish_reply_sse=False
    )

    accepted = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_react",
        source_name="VS Code",
        app_name="VS Code",
        width=320,
        height=180,
        current_image=BytesUpload(make_webp_bytes()),
        anchor_image=None,
        local_diff_json=None,
        trace_id="trace_b_react",
    )
    assert accepted.status == "accepted"
    await executor.wait_for_idle()

    # 零气泡、零预算消耗、推送 pet_reaction、且 L1 工作记忆已追加
    assert state["sent_plans"] == []
    assert state["profile"].proactive_policy_state["daily_bubble_used"] == 0  # type: ignore[index]
    assert len(publisher.events) == 1
    user_id, event_name, payload = publisher.events[0]
    assert user_id == 2
    assert event_name == "pet_reaction"
    assert payload["display_target"] == "live2d"
    assert payload["emotion"] == "happy"
    assert payload["micro_action"] == "nod"
    assert payload["duration_ms"] == 2400

    nodes = await state["working_memory"].list_nodes(user_id=2, character_id=3)  # type: ignore[attr-defined]
    assert len(nodes) == 1
    assert nodes[0].action == "react_only"


async def test_use_case_d_feedback_aimd_backoff_affinity_downgrade_and_recovery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    llm = FakeVLMClient(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="major",
            activity="coding",
            app_category="ide_coding",
            topic_tag="debug_lint",
            workstream_pattern="stuck_loop",
            confidence=86,
            salience_score=80,
            scene_summary="正在修 ESLint 报错",
            visual_evidence="终端出现 no-unused-vars",
            visual_anchors=["no-unused-vars"],
            emotion="calm",
            micro_action="peek",
            bubble_text="ESLint 的未用变量提醒可以顺手清一下哦",
            compact_text="ESLint 未用变量可以顺手清下",
            memory_draft="CONTACT_USER 在修复 ESLint 未用变量报错",
        )
    )
    executor, _, state = wire_proactive_observe_harness(
        monkeypatch, llm_client=llm, publish_reply_sse=False
    )

    # 连续 2 次 dismiss -> AIMD 1x(600s) -> 2x(1200s) -> 4x(2400s)，且 ide_coding affinity <= -0.6
    r1 = await executor.record_proactive_feedback(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int_1",
            signal_type="bubble_dismiss",
            topic_tag="debug_lint",
            app_category="ide_coding",
        ),
    )
    assert r1.consecutive_ignores == 1
    assert r1.effective_interval_seconds == 1200

    r2 = await executor.record_proactive_feedback(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int_2",
            signal_type="bubble_dismiss",
            topic_tag="debug_lint",
            app_category="ide_coding",
        ),
    )
    assert r2.consecutive_ignores == 2
    assert r2.effective_interval_seconds == 2400
    assert state["profile"].proactive_policy_state["topic_affinity"]["ide_coding"] <= -0.6  # type: ignore[index]

    # 重建新 executor 实例（模拟重启后状态持久化仍在），亲和度 <= -0.6 自动把 bubble_comment 降级为 react_only
    persisted_state = dict(state["profile"].proactive_policy_state)  # type: ignore[attr-defined]
    persisted_state["last_screen_triggered_at"] = None
    executor2, publisher2, state2 = wire_proactive_observe_harness(
        monkeypatch,
        llm_client=llm,
        profile_state=persisted_state,
        publish_reply_sse=False,
    )
    accepted = await executor2.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_low_affinity",
        source_name="VS Code",
        app_name="VS Code",
        width=320,
        height=180,
        current_image=BytesUpload(make_webp_bytes()),
        anchor_image=None,
        local_diff_json=None,
        trace_id="trace_d_low_affinity",
    )
    assert accepted.status == "accepted"
    await executor2.wait_for_idle()

    assert state2["sent_plans"] == []
    low_aff_nodes = await state2["working_memory"].list_nodes(user_id=2, character_id=3)  # type: ignore[attr-defined]
    assert low_aff_nodes[-1].action == "react_only"
    assert publisher2.events[0][1] == "pet_reaction"

    # 正向 bubble_reply -> 清零连续忽略、恢复基准冷却 600s
    recovered = await executor2.record_proactive_feedback(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        payload=Live2DProactiveFeedbackRequest(
            interaction_id="int_3",
            signal_type="bubble_reply",
            topic_tag="debug_lint",
            app_category="ide_coding",
        ),
    )
    assert recovered.consecutive_ignores == 0
    assert recovered.effective_interval_seconds == 600


async def test_semantic_topic_duplicate_downgrades_bubble_comment_to_react_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    wm_store = create_screen_working_memory_store(redis_client=None)
    await wm_store.append_node(
        user_id=2,
        character_id=3,
        node=ScreenWorkingMemoryNode(
            ts=datetime.now(timezone.utc).isoformat(),
            observation_id="obs_prev",
            app_category="ide_coding",
            activity="coding",
            scene_summary="正在排查 TS2345 空值报错",
            topic_tag="debug_ts2345",
            action="bubble_comment",
            workstream_pattern="stuck_loop",
            visual_anchors=("TS2345",),
        ),
    )
    llm = FakeVLMClient(
        ScreenProactiveReply(
            action="bubble_comment",
            change_level="minor",
            activity="coding",
            app_category="ide_coding",
            topic_tag="debug_ts2345",
            workstream_pattern="stuck_loop",
            confidence=85,
            salience_score=76,
            scene_summary="还是在看 TS2345 空值报错",
            visual_evidence="依然是 TS2345",
            visual_anchors=["TS2345"],
            emotion="calm",
            micro_action="nod",
            bubble_text="TS2345 还没修完呀，加油哦",
            compact_text="TS2345 还在修呀",
            memory_draft="CONTACT_USER 继续排查 TS2345",
        )
    )
    executor, publisher, state = wire_proactive_observe_harness(
        monkeypatch,
        llm_client=llm,
        working_memory_store=wm_store,
        publish_reply_sse=False,
    )
    accepted = await executor.accept_proactive_observe(
        db=TrackingTxDb(),  # type: ignore[arg-type]
        user_id=2,
        character_id=3,
        candidate_id="cand_dup",
        source_name="VS Code",
        app_name="VS Code",
        width=320,
        height=180,
        current_image=BytesUpload(make_webp_bytes()),
        anchor_image=None,
        local_diff_json=None,
        trace_id="trace_sem_dup",
    )
    assert accepted.status == "accepted"
    await executor.wait_for_idle()

    assert state["sent_plans"] == []
    dup_nodes = await state["working_memory"].list_nodes(user_id=2, character_id=3)  # type: ignore[attr-defined]
    assert dup_nodes[-1].action == "react_only"
    assert publisher.events[0][1] == "pet_reaction"
