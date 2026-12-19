import json

import pytest
from fastapi.responses import JSONResponse

from app.api.v1 import system
from app.api.v1.router import api_router


def test_system_router_registers_ready_endpoint() -> None:
    paths = {route.path for route in api_router.routes}

    assert "/system/ready" in paths


@pytest.mark.asyncio
async def test_system_ready_response(monkeypatch: pytest.MonkeyPatch) -> None:
    async def ok_probe() -> None:
        return None

    monkeypatch.setattr(system, "_check_postgres_ready", ok_probe)
    monkeypatch.setattr(system, "_check_redis_ready", ok_probe)

    response = await system.read_system_ready()

    assert response["success"] is True
    assert response["data"] == {
        "status": "ready",
        "service": "backend_cloud",
        "debug_enabled": True,
        "checks": {
            "postgres": "ok",
            "redis": "ok",
        },
    }


@pytest.mark.asyncio
async def test_system_ready_hides_debug_capability_in_production(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def ok_probe() -> None:
        return None

    monkeypatch.setattr(system, "_check_postgres_ready", ok_probe)
    monkeypatch.setattr(system, "_check_redis_ready", ok_probe)
    monkeypatch.setattr(system.settings, "ENV", "production")

    response = await system.read_system_ready()

    assert response["data"]["debug_enabled"] is False


@pytest.mark.asyncio
async def test_system_ready_returns_503_when_postgres_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def failing_postgres() -> None:
        raise RuntimeError("postgres down")

    async def ok_redis() -> None:
        return None

    monkeypatch.setattr(system, "_check_postgres_ready", failing_postgres)
    monkeypatch.setattr(system, "_check_redis_ready", ok_redis)

    response = await system.read_system_ready()

    assert isinstance(response, JSONResponse)
    assert response.status_code == 503
    payload = json.loads(response.body)
    assert payload["success"] is False
    assert payload["error"]["code"] == "SERVICE_NOT_READY"
    assert payload["error"]["details"]["checks"] == {
        "postgres": "error",
        "redis": "ok",
    }


@pytest.mark.asyncio
async def test_system_ready_returns_503_when_redis_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def ok_postgres() -> None:
        return None

    async def failing_redis() -> None:
        raise RuntimeError("redis down")

    monkeypatch.setattr(system, "_check_postgres_ready", ok_postgres)
    monkeypatch.setattr(system, "_check_redis_ready", failing_redis)

    response = await system.read_system_ready()

    assert isinstance(response, JSONResponse)
    assert response.status_code == 503
    payload = json.loads(response.body)
    assert payload["success"] is False
    assert payload["error"]["code"] == "SERVICE_NOT_READY"
    assert payload["error"]["details"]["checks"] == {
        "postgres": "ok",
        "redis": "error",
    }
