"""校验 canonical API Router 的聚合边界、无重复注册与 SSE 无长事务会话约束。"""

from __future__ import annotations

from fastapi.routing import APIRoute

from app.api.dependencies import get_current_user, get_current_user_without_session_hold
from app.api.v1 import (
    avatars,
    chat_messages,
    conversations,
    live2d_proactive,
    live2d_proactive_debug,
    runtime_debug,
    screen_observation_debug,
)
from app.api.v1.router import api_router
from app.db.database import get_async_db


def test_top_level_api_router_has_no_duplicate_method_path_registration() -> None:
    route_keys = _route_keys(api_router)

    assert route_keys
    assert len(route_keys) == len(set(route_keys))


def test_canonical_routers_are_registered_under_expected_tags() -> None:
    aichat_keys = [
        *_route_keys(conversations.router),
        *_route_keys(chat_messages.router),
        *_route_keys(live2d_proactive.router),
    ]
    debug_keys = [
        *_route_keys(runtime_debug.router, prefix="/debug"),
        *_route_keys(screen_observation_debug.router, prefix="/debug"),
        *_route_keys(live2d_proactive_debug.router, prefix="/debug"),
    ]
    avatar_keys = _route_keys(avatars.router)

    top_level_keys = set(_route_keys(api_router))
    assert set(aichat_keys) <= top_level_keys
    assert set(debug_keys) <= top_level_keys
    assert set(avatar_keys) <= top_level_keys

    _assert_top_level_tags(aichat_keys, expected_tag="AIChat")
    _assert_top_level_tags(debug_keys, expected_tag="Debug")
    _assert_top_level_tags(avatar_keys, expected_tag="Avatars")


def test_sse_stream_does_not_hold_db_session_and_authenticated_routes_require_auth() -> None:
    routers = (
        conversations.router,
        chat_messages.router,
        live2d_proactive.router,
        avatars.router,
        runtime_debug.router,
        screen_observation_debug.router,
        live2d_proactive_debug.router,
    )
    for router in routers:
        for route in router.routes:
            if not isinstance(route, APIRoute):
                continue
            dep_calls = {dependency.call for dependency in route.dependant.dependencies}
            if route.endpoint is chat_messages.stream_message_events:
                assert get_current_user_without_session_hold in dep_calls
                assert get_async_db not in dep_calls
            else:
                assert get_current_user in dep_calls
                assert get_async_db in dep_calls


def _assert_top_level_tags(route_keys: list[tuple[str, str]], *, expected_tag: str) -> None:
    expected_keys = set(route_keys)
    affected_routes = [
        route
        for route in api_router.routes
        if isinstance(route, APIRoute)
        and any((method, route.path) in expected_keys for method in route.methods or ())
    ]

    assert affected_routes
    assert all(route.tags == [expected_tag] for route in affected_routes)


def _route_keys(router: object, *, prefix: str = "") -> list[tuple[str, str]]:
    routes = getattr(router, "routes")
    return [
        (method, f"{prefix}{route.path}")
        for route in routes
        if isinstance(route, APIRoute)
        for method in sorted(route.methods or ())
    ]
