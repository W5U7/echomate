from __future__ import annotations

from app.api.v1.router import api_router


def test_relationship_stage_route_is_removed() -> None:
    paths = {route.path for route in api_router.routes}

    assert "/aichat/conversations/by-character/{character_id}/relationship-stage" not in paths
    assert "/aichat/conversations/by-character/{character_id}/messages" in paths
