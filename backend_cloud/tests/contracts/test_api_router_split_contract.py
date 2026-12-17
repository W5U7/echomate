"""冻结 canonical API Router 的聚合边界与依赖契约。"""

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
    screen_observations,
)
from app.api.v1.router import api_router
from app.db.database import get_async_db


def test_aichat_canonical_routers_are_unique_and_registered_at_top_level() -> None:
    route_keys = [
        *_route_keys(conversations.router),
        *_route_keys(chat_messages.router),
        *_route_keys(live2d_proactive.router),
    ]

    assert len(route_keys) == len(set(route_keys)) == 8
    assert set(route_keys) <= set(_route_keys(api_router))
    _assert_top_level_tags(route_keys, expected_tag="AIChat")


def test_debug_canonical_routers_are_unique_and_registered_with_debug_prefix() -> None:
    route_keys = [
        *_route_keys(runtime_debug.router, prefix="/debug"),
        *_route_keys(screen_observation_debug.router, prefix="/debug"),
        *_route_keys(live2d_proactive_debug.router, prefix="/debug"),
    ]

    assert len(route_keys) == len(set(route_keys)) == 10
    assert set(route_keys) <= set(_route_keys(api_router))
    _assert_top_level_tags(route_keys, expected_tag="Debug")


def test_avatar_and_screen_observation_routers_have_distinct_top_level_tags() -> None:
    routers = (avatars.router, screen_observations.router)
    avatar_route_keys = _route_keys(avatars.router)
    screen_observation_route_keys = _route_keys(screen_observations.router)
    route_keys = [*avatar_route_keys, *screen_observation_route_keys]

    assert len(route_keys) == len(set(route_keys)) == 5
    assert set(route_keys) <= set(_route_keys(api_router))
    _assert_top_level_tags(avatar_route_keys, expected_tag="Avatars")
    _assert_top_level_tags(screen_observation_route_keys, expected_tag="Screen Observations")

    for router in routers:
        for route in router.routes:
            if isinstance(route, APIRoute):
                assert tuple(dependency.call for dependency in route.dependant.dependencies) == (
                    get_current_user,
                    get_async_db,
                )


def test_top_level_api_router_has_no_duplicate_method_path_registration() -> None:
    route_keys = _route_keys(api_router)

    assert len(route_keys) == len(set(route_keys))


def test_split_routes_preserve_database_and_auth_dependency_order() -> None:
    routers = (
        conversations.router,
        chat_messages.router,
        live2d_proactive.router,
        runtime_debug.router,
        screen_observation_debug.router,
        live2d_proactive_debug.router,
    )
    for router in routers:
        for route in router.routes:
            if not isinstance(route, APIRoute):
                continue
            expected = (
                (get_current_user_without_session_hold,)
                if route.endpoint is chat_messages.stream_message_events
                else (get_async_db, get_current_user)
            )
            assert tuple(dependency.call for dependency in route.dependant.dependencies) == expected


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
