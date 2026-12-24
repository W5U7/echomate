"""Lightweight ASGITransport HTTP integration tests for routing, auth, status codes, and validation."""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from types import SimpleNamespace

import httpx
import pytest
from starlette.datastructures import UploadFile

import main as main_module
from app.api.dependencies import get_current_user
from app.api.v1 import avatars, live2d_proactive, llm_settings, lorebook, memory, usage
from app.db.database import get_async_db
from app.live2d_proactive.public import ProactiveMessageAttemptResult
from app.llm_settings.service import (
    LlmSettingsOverview,
    LlmSlotConfigView,
    LlmSlotDeleteResponse,
    LlmSlotTestResponse,
)
from app.llm_settings.usage_service import UsagePeriodTotals, UsageSummaryResponse
from app.schemas.chat_model import (
    Live2DCompanionActivityItem,
    Live2DCompanionActivityResponse,
    Live2DCompanionBondResponse,
    Live2DProactiveFeedbackResponse,
    Live2DProactiveObserveAcceptedResponse,
)
from app.schemas.lorebook_model import (
    LorebookEntryDeleteResponse,
    LorebookEntryResponse,
    LorebookPreviewResponse,
)
from app.schemas.memory_model import (
    CharacterMemoryDeleteResponse,
    CharacterMemoryItem,
    CharacterMemoryResponse,
    CharacterMemorySnapshotResponse,
)


NOW = datetime(2026, 7, 11, 12, 0, tzinfo=timezone.utc)


def _sample_user(*, avatar_url: str | None = None) -> SimpleNamespace:
    return SimpleNamespace(
        id=7,
        account="alice",
        nickname="Alice",
        gender=None,
        birthday=None,
        avatar_url=avatar_url,
        last_login_at=None,
        created_at=NOW,
        updated_at=NOW,
    )


def _sample_character(*, avatar_url: str | None = None) -> SimpleNamespace:
    return SimpleNamespace(
        id=3,
        user_id=7,
        name="Momo",
        avatar_url=avatar_url,
        short_description=None,
        created_at=NOW,
        updated_at=NOW,
        profile=None,
    )


@asynccontextmanager
async def _api_client(*, authenticated: bool):
    app = main_module.app
    previous_overrides = dict(app.dependency_overrides)
    app.dependency_overrides[get_async_db] = lambda: object()
    if authenticated:
        app.dependency_overrides[get_current_user] = lambda: _sample_user()
    else:
        app.dependency_overrides.pop(get_current_user, None)
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as client:
            yield client
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous_overrides)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", "/api/aichat/conversations/by-character/3/live2d/proactive-signals"),
        ("POST", "/api/aichat/conversations/by-character/3/live2d/proactive-observe"),
        ("POST", "/api/aichat/conversations/by-character/3/live2d/proactive-feedback"),
        ("GET", "/api/aichat/conversations/by-character/3/live2d/companion-bond"),
        ("POST", "/api/aichat/conversations/by-character/3/live2d/companion-bond"),
        ("GET", "/api/aichat/conversations/by-character/3/live2d/companion-activity"),
        ("POST", "/api/me/avatar"),
        ("DELETE", "/api/characters/3/avatar"),
        ("GET", "/api/settings/llm"),
        ("GET", "/api/usage/summary"),
        ("GET", "/api/characters/3/lorebook"),
        ("GET", "/api/memory/characters/3"),
    ],
)
async def test_protected_api_routes_reject_unauthenticated_requests_with_401(
    method: str,
    path: str,
) -> None:
    async with _api_client(authenticated=False) as client:
        response = await client.request(method, path)

    assert response.status_code == 401
    body = response.json()
    assert body["success"] is False
    assert response.headers["x-trace-id"] == body["meta"]["trace_id"]


@pytest.mark.asyncio
async def test_live2d_proactive_and_avatar_http_routes_parse_multipart_and_status_codes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_enqueue(**_kwargs: object) -> ProactiveMessageAttemptResult:
        return ProactiveMessageAttemptResult(task_id="task-idle", status="queued")

    async def fake_accept(**kwargs: object) -> Live2DProactiveObserveAcceptedResponse:
        assert isinstance(kwargs["current_image"], UploadFile)
        assert await kwargs["current_image"].read() == b"fake-webp"
        return Live2DProactiveObserveAcceptedResponse(
            status="accepted",
            candidate_id=str(kwargs["candidate_id"]),
            observation_id="obs-1",
            trace_id=str(kwargs["trace_id"]),
            next_check_after_seconds=600,
        )

    async def fake_feedback(**_kwargs: object) -> Live2DProactiveFeedbackResponse:
        return Live2DProactiveFeedbackResponse(
            interaction_id="int-1",
            signal_type="bubble_dismiss",
            effective_interval_seconds=1200,
            consecutive_ignores=1,
            daily_bubble_used=1,
            daily_bubble_budget=24,
        )

    async def fake_set_user_avatar(**kwargs: object) -> SimpleNamespace:
        assert isinstance(kwargs["file"], UploadFile)
        assert await kwargs["file"].read() == b"fake-png"
        return _sample_user(avatar_url="/uploads/avatars/users/7/new.png")

    async def fake_clear_user_avatar(**kwargs: object) -> SimpleNamespace:
        assert kwargs["user"].id == 7  # type: ignore[attr-defined]
        return _sample_user(avatar_url=None)

    async def fake_set_char_avatar(**kwargs: object) -> SimpleNamespace:
        assert kwargs["user_id"] == 7
        assert kwargs["character_id"] == 3
        assert isinstance(kwargs["file"], UploadFile)
        assert await kwargs["file"].read() == b"fake-char-png"
        return _sample_character(avatar_url="/uploads/avatars/characters/3/new.png")

    async def fake_clear_char_avatar(**kwargs: object) -> SimpleNamespace:
        assert kwargs["user_id"] == 7
        assert kwargs["character_id"] == 3
        return _sample_character(avatar_url=None)

    monkeypatch.setattr(live2d_proactive.chat_flow_service, "enqueue_live2d_proactive_message", fake_enqueue)
    monkeypatch.setattr(live2d_proactive.proactive_observe_executor, "accept_proactive_observe", fake_accept)
    monkeypatch.setattr(live2d_proactive.proactive_observe_executor, "record_proactive_feedback", fake_feedback)
    monkeypatch.setattr(avatars, "set_current_user_avatar", fake_set_user_avatar)
    monkeypatch.setattr(avatars, "clear_current_user_avatar", fake_clear_user_avatar)
    monkeypatch.setattr(avatars, "set_character_avatar", fake_set_char_avatar)
    monkeypatch.setattr(avatars, "clear_character_avatar", fake_clear_char_avatar)

    async with _api_client(authenticated=True) as client:
        r_sig = await client.post(
            "/api/aichat/conversations/by-character/3/live2d/proactive-signals",
            json={"candidate_id": "cand-1"},
            headers={"X-Trace-Id": "trace-sig"},
        )
        assert r_sig.status_code == 202
        assert r_sig.json()["data"]["task_id"] == "task-idle"
        assert r_sig.headers["x-trace-id"] == "trace-sig"

        r_obs = await client.post(
            "/api/aichat/conversations/by-character/3/live2d/proactive-observe",
            files={"current_image": ("frame.webp", b"fake-webp", "image/webp")},
            data={"candidate_id": "cand-obs", "source_name": "VS Code", "width": "320", "height": "180"},
        )
        assert r_obs.status_code == 202
        assert r_obs.json()["message"] == "accepted"
        assert r_obs.json()["data"]["observation_id"] == "obs-1"

        r_obs_bad = await client.post(
            "/api/aichat/conversations/by-character/3/live2d/proactive-observe",
            files={"width": ("bad.bin", b"\xff\xfe", "application/octet-stream")},
        )
        assert r_obs_bad.status_code == 422
        bad_details = r_obs_bad.json()["error"]["details"]
        assert any(err["loc"] == ["body", "width"] and err["input"] == "bad.bin" for err in bad_details)

        r_fb = await client.post(
            "/api/aichat/conversations/by-character/3/live2d/proactive-feedback",
            json={"interaction_id": "int-1", "signal_type": "bubble_dismiss", "topic_tag": "coding"},
        )
        assert r_fb.status_code == 200
        assert r_fb.json()["data"]["effective_interval_seconds"] == 1200

        r_av_up = await client.post(
            "/api/me/avatar",
            files={"file": ("avatar.png", b"fake-png", "image/png")},
        )
        assert r_av_up.status_code == 200
        assert r_av_up.json()["data"]["avatar_url"] == "/uploads/avatars/users/7/new.png"

        r_av_user_del = await client.delete("/api/me/avatar")
        assert r_av_user_del.status_code == 200
        assert r_av_user_del.json()["data"]["avatar_url"] is None

        r_av_char_up = await client.post(
            "/api/characters/3/avatar",
            files={"file": ("char.png", b"fake-char-png", "image/png")},
        )
        assert r_av_char_up.status_code == 200
        assert r_av_char_up.json()["data"]["avatar_url"] == "/uploads/avatars/characters/3/new.png"

        r_av_del = await client.delete("/api/characters/3/avatar")
        assert r_av_del.status_code == 200
        assert r_av_del.json()["data"]["avatar_url"] is None


@pytest.mark.asyncio
async def test_settings_usage_lorebook_and_memory_http_routes_enforce_validation_and_envelopes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    slot_view = LlmSlotConfigView(
        slot="text_primary",
        enabled=True,
        has_custom_key=True,
        provider_preset="deepseek",
        base_url="https://api.deepseek.com/v1",
        model="deepseek-chat",
        masked_key="sk-••••••1234",
        compat_send_thinking=True,
        compat_json_object=True,
        verification_status="verified",
        last_verified_at=NOW,
        last_latency_ms=80,
        last_error_code=None,
        last_error_message=None,
        updated_at=NOW,
    )

    async def fake_overview(**kwargs: object) -> LlmSettingsOverview:
        assert kwargs["user_id"] == 7
        return LlmSettingsOverview(allow_private_endpoints=True, slots=[slot_view])

    async def fake_upsert_slot(**kwargs: object) -> LlmSlotConfigView:
        assert kwargs["user_id"] == 7
        assert kwargs["slot"] == "text_primary"
        return slot_view

    async def fake_test_slot(**kwargs: object) -> LlmSlotTestResponse:
        assert kwargs["user_id"] == 7
        assert kwargs["slot"] == "text_primary"
        return LlmSlotTestResponse(
            ok=True,
            latency_ms=80,
            error_code=None,
            message="ok",
            slot_config=slot_view,
        )

    async def fake_delete_slot(**kwargs: object) -> LlmSlotDeleteResponse:
        assert kwargs["user_id"] == 7
        assert kwargs["slot"] == "text_primary"
        return LlmSlotDeleteResponse(slot="text_primary", cleared=True, slot_config=slot_view)

    async def fake_usage(**kwargs: object) -> UsageSummaryResponse:
        assert kwargs["user_id"] == 7
        assert kwargs["tz_name"] == "Asia/Shanghai"
        bucket = UsagePeriodTotals(total_tokens=120, request_count=2)
        return UsageSummaryResponse(timezone="Asia/Shanghai", today=bucket, month=bucket, all_time=bucket)

    lorebook_entry = LorebookEntryResponse(
        id=7,
        character_id=3,
        title="背景设定",
        content="住在台北。",
        trigger_type="keyword",
        keys=["台北"],
        regex_pattern=None,
        priority=90,
        token_budget=120,
        enabled=True,
        created_at=NOW,
        updated_at=NOW,
    )

    async def fake_list_lorebook(**kwargs: object) -> list[LorebookEntryResponse]:
        assert kwargs["current_user"].id == 7  # type: ignore[attr-defined]
        assert kwargs["character_id"] == 3
        return [lorebook_entry]

    async def fake_preview_lorebook(**kwargs: object) -> LorebookPreviewResponse:
        assert kwargs["character_id"] == 3
        return LorebookPreviewResponse(text=str(kwargs["text"]), matched_entries=[])

    async def fake_update_lorebook(**kwargs: object) -> LorebookEntryResponse:
        assert kwargs["current_user"].id == 7  # type: ignore[attr-defined]
        assert kwargs["entry_id"] == 7
        return lorebook_entry

    async def fake_delete_lorebook(**kwargs: object) -> LorebookEntryDeleteResponse:
        assert kwargs["current_user"].id == 7  # type: ignore[attr-defined]
        assert kwargs["entry_id"] == 7
        return LorebookEntryDeleteResponse(result="deleted", entry_id=7)

    memory_item = CharacterMemoryItem(
        id=31,
        user_id=7,
        character_id=3,
        category="note",
        content="记住这个",
        pinned=True,
        salience=75,
        created_at=NOW,
        updated_at=NOW,
    )

    async def fake_mem_snapshot(**kwargs: object) -> CharacterMemorySnapshotResponse:
        assert kwargs["user_id"] == 7
        assert kwargs["character_id"] == 3
        return CharacterMemorySnapshotResponse(
            user_id=7,
            character_id=3,
            conversation_id=100,
            memories=[memory_item],
            conversation_summary=None,
        )

    async def fake_mem_delete(**kwargs: object) -> CharacterMemoryDeleteResponse:
        assert kwargs["user_id"] == 7
        assert kwargs["memory_id"] == 31
        return CharacterMemoryDeleteResponse(result="deleted", memory_id=31)

    async def fake_mem_create(**kwargs: object) -> CharacterMemoryResponse:
        assert kwargs["user_id"] == 7
        assert kwargs["character_id"] == 3
        return CharacterMemoryResponse(memory=memory_item)

    async def fake_mem_update(**kwargs: object) -> CharacterMemoryResponse:
        assert kwargs["user_id"] == 7
        assert kwargs["memory_id"] == 31
        assert kwargs["updates"] == {"pinned": False}
        return CharacterMemoryResponse(memory=memory_item.model_copy(update={"pinned": False}))

    monkeypatch.setattr(llm_settings.llm_settings_service, "get_overview", fake_overview)
    monkeypatch.setattr(llm_settings.llm_settings_service, "upsert_slot", fake_upsert_slot)
    monkeypatch.setattr(llm_settings.llm_settings_service, "test_slot", fake_test_slot)
    monkeypatch.setattr(llm_settings.llm_settings_service, "delete_slot", fake_delete_slot)
    monkeypatch.setattr(usage.usage_summary_service, "get_summary", fake_usage)
    monkeypatch.setattr(lorebook, "list_lorebook_entries", fake_list_lorebook)
    monkeypatch.setattr(lorebook, "preview_lorebook_entries", fake_preview_lorebook)
    monkeypatch.setattr(lorebook, "update_lorebook_entry", fake_update_lorebook)
    monkeypatch.setattr(lorebook, "delete_lorebook_entry", fake_delete_lorebook)
    monkeypatch.setattr(memory.memory_service, "get_character_memory_snapshot", fake_mem_snapshot)
    monkeypatch.setattr(memory.memory_service, "create_character_memory", fake_mem_create)
    monkeypatch.setattr(memory.memory_service, "update_character_memory", fake_mem_update)
    monkeypatch.setattr(memory.memory_service, "delete_character_memory", fake_mem_delete)

    async with _api_client(authenticated=True) as client:
        assert (await client.get("/api/settings/llm")).status_code == 200
        r_put_slot = await client.put(
            "/api/settings/llm/slots/text_primary",
            json={
                "enabled": True,
                "provider_preset": "deepseek",
                "base_url": "https://api.deepseek.com/v1",
                "model": "deepseek-chat",
                "api_key": None,
                "compat_send_thinking": True,
                "compat_json_object": True,
            },
        )
        assert r_put_slot.status_code == 200
        assert r_put_slot.json()["data"]["slot"] == "text_primary"
        assert (await client.post("/api/settings/llm/slots/text_primary/test")).status_code == 200
        assert (await client.delete("/api/settings/llm/slots/text_primary")).status_code == 200
        assert (await client.get("/api/usage/summary", params={"tz": "Asia/Shanghai"})).json()["data"]["today"]["total_tokens"] == 120

        assert (await client.get("/api/characters/3/lorebook")).json()["data"][0]["title"] == "背景设定"
        assert (await client.post("/api/characters/3/lorebook/preview", json={"text": "台北"})).status_code == 200
        assert (await client.post("/api/characters/3/lorebook", json={"title": "", "content": ""})).status_code == 422
        assert (await client.patch("/api/lorebook/7", json={"enabled": False})).status_code == 200
        assert (await client.delete("/api/lorebook/7")).json()["data"]["entry_id"] == 7

        assert (await client.get("/api/memory/characters/3")).json()["data"]["memories"][0]["id"] == 31
        assert (await client.post("/api/memory/characters/3", json={"category": "note", "content": "记住这个", "pinned": True})).status_code == 200
        r_mem_patch = await client.patch("/api/memory/31", json={"pinned": False})
        assert r_mem_patch.status_code == 200
        assert r_mem_patch.json()["data"]["memory"]["pinned"] is False

        # ValueError inside Pydantic validator and raw non-UTF-8 body both produce 422 JSON (never 500)
        r_mem_null = await client.patch("/api/memory/31", json={"content": None})
        assert r_mem_null.status_code == 422
        null_body = r_mem_null.json()
        assert null_body["error"]["code"] == "VALIDATION_ERROR"
        assert isinstance(null_body["error"]["details"][0]["ctx"]["error"], str)

        r_mem_bin = await client.post(
            "/api/memory/characters/3",
            content=b"\xff\xfe",
            headers={"Content-Type": "application/octet-stream"},
        )
        assert r_mem_bin.status_code == 422
        assert r_mem_bin.json()["error"]["code"] == "VALIDATION_ERROR"

        assert (await client.delete("/api/memory/31")).json()["data"]["result"] == "deleted"


@pytest.mark.asyncio
async def test_phase2_companion_bond_and_activity_http_routes_and_strict_validation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sample_bond = Live2DCompanionBondResponse(
        pet_affinity=0.64,
        play_count=4,
        bounce_count=2,
        mood_stance="playful",
        cool_down_until=None,
        last_interaction_kind="slime_stress_bounce",
        last_interaction_at="2026-07-11T12:00:00+00:00",
    )

    async def fake_get_bond(**kwargs: object) -> Live2DCompanionBondResponse:
        assert kwargs["user_id"] == 7
        assert kwargs["character_id"] == 3
        return sample_bond

    async def fake_sync_bond(**kwargs: object) -> Live2DCompanionBondResponse:
        assert kwargs["user_id"] == 7
        assert kwargs["character_id"] == 3
        payload = kwargs["payload"]
        assert payload.pet_affinity == 0.85  # type: ignore[attr-defined]
        assert payload.bounce_delta == 1  # type: ignore[attr-defined]
        return sample_bond.model_copy(update={"pet_affinity": 0.85, "bounce_count": 3})

    async def fake_get_activity(**kwargs: object) -> Live2DCompanionActivityResponse:
        assert kwargs["user_id"] == 7
        assert kwargs["character_id"] == 3
        return Live2DCompanionActivityResponse(
            items=[
                Live2DCompanionActivityItem(
                    ts="2026-07-11T12:00:00+00:00",
                    observation_id="obs-spotme-1",
                    action="react_only",
                    app_category="ide",
                    activity="coding",
                    workstream_pattern="deep_focus",
                    summary_label="微表情陪伴 · 深度专注写代码",
                )
            ],
            companion_bond=sample_bond,
            daily_bubble_used=3,
            daily_bubble_budget=18,
        )

    monkeypatch.setattr(live2d_proactive.proactive_observe_executor, "get_companion_bond", fake_get_bond)
    monkeypatch.setattr(live2d_proactive.proactive_observe_executor, "sync_companion_bond", fake_sync_bond)
    monkeypatch.setattr(live2d_proactive.proactive_observe_executor, "get_companion_activity", fake_get_activity)

    async with _api_client(authenticated=True) as client:
        r_get_bond = await client.get("/api/aichat/conversations/by-character/3/live2d/companion-bond")
        assert r_get_bond.status_code == 200
        assert r_get_bond.json()["data"]["pet_affinity"] == 0.64

        r_sync_bond = await client.post(
            "/api/aichat/conversations/by-character/3/live2d/companion-bond",
            json={
                "pet_affinity": 0.85,
                "bounce_delta": 1,
                "mood_stance": "playful",
                "interaction_kind": "slime_stress_bounce",
                "record_stress_relief_memory": True,
            },
        )
        assert r_sync_bond.status_code == 200
        assert r_sync_bond.json()["data"]["bounce_count"] == 3

        # Out-of-range affinity, excessive delta, and unknown extra fields rejected with 422
        assert (
            await client.post(
                "/api/aichat/conversations/by-character/3/live2d/companion-bond",
                json={"pet_affinity": 1.5},
            )
        ).status_code == 422
        assert (
            await client.post(
                "/api/aichat/conversations/by-character/3/live2d/companion-bond",
                json={"play_delta": 99},
            )
        ).status_code == 422
        assert (
            await client.post(
                "/api/aichat/conversations/by-character/3/live2d/companion-bond",
                json={"unexpected_field": True},
            )
        ).status_code == 422

        r_activity = await client.get("/api/aichat/conversations/by-character/3/live2d/companion-activity")
        assert r_activity.status_code == 200
        activity_data = r_activity.json()["data"]
        assert activity_data["daily_bubble_budget"] == 18
        assert activity_data["items"][0]["summary_label"] == "微表情陪伴 · 深度专注写代码"
