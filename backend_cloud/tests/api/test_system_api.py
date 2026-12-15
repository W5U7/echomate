import pytest

from app.api.v1 import system
from app.api.v1.router import api_router


def test_system_router_registers_ready_endpoint() -> None:
    paths = {route.path for route in api_router.routes}

    assert "/system/ready" in paths


@pytest.mark.asyncio
async def test_system_ready_response() -> None:
    response = await system.read_system_ready()

    assert response["success"] is True
    assert response["data"] == {
        "status": "ready",
        "service": "backend_cloud",
        "debug_enabled": True,
    }


@pytest.mark.asyncio
async def test_system_ready_hides_debug_capability_in_production(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(system.settings, "ENV", "production")

    response = await system.read_system_ready()

    assert response["data"]["debug_enabled"] is False
