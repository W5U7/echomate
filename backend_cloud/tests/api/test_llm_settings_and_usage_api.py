from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi.routing import APIRoute

from app.api.dependencies import get_current_user
from app.api.v1 import llm_settings as llm_settings_api
from app.api.v1 import usage as usage_api
from app.api.v1.router import api_router
from app.db.database import get_async_db
from app.llm_settings.service import LlmRoutingUpdateRequest, LlmSlotUpsertRequest


class _FakeModel:
    def __init__(self, payload: dict[str, object]) -> None:
        self._payload = payload

    def model_dump(self, **_: object) -> dict[str, object]:
        return self._payload


def test_settings_and_usage_routes_registered_with_auth_dependencies() -> None:
    paths = {route.path for route in api_router.routes}
    assert "/settings/llm" in paths
    assert "/settings/llm/routing" in paths
    assert "/settings/llm/slots/{slot}" in paths
    assert "/settings/llm/slots/{slot}/test" in paths
    assert "/usage/analytics" in paths
    assert "/usage/export" in paths

    for router in (llm_settings_api.router, usage_api.router):
        for route in router.routes:
            if isinstance(route, APIRoute):
                deps = tuple(dep.call for dep in route.dependant.dependencies)
                assert deps == (get_async_db, get_current_user)


@pytest.mark.asyncio
async def test_llm_settings_and_usage_routes_delegate_with_current_user(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, dict[str, object]]] = []

    async def fake_overview(**kwargs: object) -> _FakeModel:
        calls.append(("overview", kwargs))
        return _FakeModel({"fallback_to_platform_enabled": True, "slots": []})

    async def fake_routing(**kwargs: object) -> _FakeModel:
        calls.append(("routing", kwargs))
        return _FakeModel({"fallback_to_platform_enabled": False, "slots": []})

    async def fake_upsert(**kwargs: object) -> _FakeModel:
        calls.append(("upsert", kwargs))
        return _FakeModel({"slot": "text_primary", "masked_key": "sk-••••••1234"})

    async def fake_test(**kwargs: object) -> _FakeModel:
        calls.append(("test", kwargs))
        return SimpleNamespace(
            message="连接正常 · 延迟 80ms",
            model_dump=lambda **_: {"ok": True, "latency_ms": 80, "error_code": None, "message": "连接正常 · 延迟 80ms"},
        )  # type: ignore[return-value]

    async def fake_delete(**kwargs: object) -> _FakeModel:
        calls.append(("delete", kwargs))
        return _FakeModel({"slot": "text_primary", "cleared": True})

    async def fake_analytics(**kwargs: object) -> _FakeModel:
        calls.append(("analytics", kwargs))
        return _FakeModel({"timezone": "Asia/Shanghai", "series": []})

    async def fake_export(**kwargs: object) -> tuple[str, bytes]:
        calls.append(("export", kwargs))
        return "echomate-usage.csv", b"\xef\xbb\xbftime_bucket\r\n"

    monkeypatch.setattr(llm_settings_api.llm_settings_service, "get_overview", fake_overview)
    monkeypatch.setattr(llm_settings_api.llm_settings_service, "update_routing", fake_routing)
    monkeypatch.setattr(llm_settings_api.llm_settings_service, "upsert_slot", fake_upsert)
    monkeypatch.setattr(llm_settings_api.llm_settings_service, "test_slot", fake_test)
    monkeypatch.setattr(llm_settings_api.llm_settings_service, "delete_slot", fake_delete)
    monkeypatch.setattr(usage_api.usage_analytics_service, "get_analytics", fake_analytics)
    monkeypatch.setattr(usage_api.usage_analytics_service, "export_csv", fake_export)

    db = object()
    user = SimpleNamespace(id=99)

    r1 = await llm_settings_api.get_llm_settings(db=db, current_user=user)  # type: ignore[arg-type]
    r2 = await llm_settings_api.update_llm_routing(
        payload=LlmRoutingUpdateRequest(fallback_to_platform_enabled=False),
        db=db,  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
    )
    r3 = await llm_settings_api.upsert_llm_slot(
        slot="text_primary",
        payload=LlmSlotUpsertRequest(
            provider_preset="deepseek",
            base_url="https://api.deepseek.com/v1",
            model="deepseek-v4-flash",
            api_key="sk-" + "demo-route-1234",
        ),
        db=db,  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
    )
    r4 = await llm_settings_api.test_llm_slot(
        slot="text_primary",
        payload=None,
        db=db,  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
    )
    r5 = await llm_settings_api.delete_llm_slot(
        slot="text_primary",
        db=db,  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
    )
    r6 = await usage_api.get_usage_analytics(
        preset="7d",
        tz="Asia/Shanghai",
        db=db,  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
    )
    r7 = await usage_api.export_usage_csv(
        preset="7d",
        tz="Asia/Shanghai",
        db=db,  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
    )

    assert r1["success"] is True
    assert r2["data"]["fallback_to_platform_enabled"] is False  # type: ignore[index]
    assert r3["data"]["masked_key"] == "sk-••••••1234"  # type: ignore[index]
    assert r4["data"]["ok"] is True  # type: ignore[index]
    assert r5["data"]["cleared"] is True  # type: ignore[index]
    assert r6["data"]["timezone"] == "Asia/Shanghai"  # type: ignore[index]
    assert r7.media_type == "text/csv; charset=utf-8"
    assert 'attachment; filename="echomate-usage.csv"' in r7.headers["content-disposition"]
    assert r7.headers["access-control-expose-headers"] == "Content-Disposition"
    assert all(call_kwargs["user_id"] == 99 for _, call_kwargs in calls)
