"""校验受保护路由的鉴权依赖与 SSE 无长事务会话约束。"""

from __future__ import annotations

from fastapi.routing import APIRoute

from app.api.dependencies import get_current_user, get_current_user_without_session_hold
from app.api.v1 import (
    avatars,
    characters,
    chat_messages,
    conversations,
    live2d_proactive,
    llm_settings,
    lorebook,
    memory,
    usage,
)
from app.db.database import get_async_db


def test_sse_stream_does_not_hold_db_session_and_authenticated_routes_require_auth() -> None:
    routers = (
        characters.router,
        conversations.router,
        chat_messages.router,
        live2d_proactive.router,
        avatars.router,
        llm_settings.router,
        lorebook.router,
        memory.router,
        usage.router,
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
