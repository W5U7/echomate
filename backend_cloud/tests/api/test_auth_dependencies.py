from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from app.api import dependencies
from app.api.v1.router import api_router
from app.core.errors import UnauthorizedError
from app.core.security import create_access_token
from app.models.enums import UserStatus
from app.services import auth_service


def make_request() -> SimpleNamespace:
    return SimpleNamespace(cookies={})


def make_user(**overrides: object) -> SimpleNamespace:
    values = {
        "id": 1,
        "account": "alice",
        "role_type": "user",
        "status": UserStatus.ACTIVE,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def make_session(**overrides: object) -> SimpleNamespace:
    values = {
        "expires_at": datetime.now(timezone.utc) + timedelta(days=1),
        "revoked_at": None,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def test_auth_router_registers_change_password() -> None:
    paths = {route.path for route in api_router.routes}

    assert "/auth/change-password" in paths


def test_auth_router_registers_update_profile() -> None:
    profile_methods = {
        method
        for route in api_router.routes
        if route.path == "/me"
        for method in getattr(route, "methods", set())
    }

    assert "PATCH" in profile_methods


def test_auth_router_registers_current_user_avatar() -> None:
    avatar_methods = {
        method
        for route in api_router.routes
        if route.path == "/me/avatar"
        for method in getattr(route, "methods", set())
    }

    assert avatar_methods == {"DELETE", "POST"}


class _FakeJoinResult:
    def __init__(self, row: tuple[object, object] | None) -> None:
        self._row = row

    def first(self) -> tuple[object, object] | None:
        return self._row


class _FakeAuthDb:
    def __init__(self, row: tuple[object, object] | None) -> None:
        self._row = row

    async def execute(self, _stmt: object) -> _FakeJoinResult:
        return _FakeJoinResult(self._row)


@pytest.mark.asyncio
async def test_get_current_user_validates_access_session(monkeypatch: pytest.MonkeyPatch) -> None:
    user = make_user()
    calls: list[tuple[str, str]] = []

    async def fake_authenticate(*, db, account, session_id):  # type: ignore[no-untyped-def]
        calls.append((account, session_id))
        return user

    monkeypatch.setattr(dependencies, "authenticate_active_user_session", fake_authenticate)

    token = await create_access_token(
        {
            "sub": "alice",
            "uid": user.id,
            "role": "user",
            "sid": "session-1",
        }
    )

    current_user = await dependencies.get_current_user(
        request=make_request(),  # type: ignore[arg-type]
        authorization=f"Bearer {token}",
        db=object(),  # type: ignore[arg-type]
    )

    assert current_user is user
    assert calls == [("alice", "session-1")]


@pytest.mark.asyncio
async def test_get_current_user_rejects_access_token_without_sid() -> None:
    token = await create_access_token({"sub": "alice", "uid": 1, "role": "user"})

    with pytest.raises(UnauthorizedError) as exc_info:
        await dependencies.get_current_user(
            request=make_request(),  # type: ignore[arg-type]
            authorization=f"Bearer {token}",
            db=object(),  # type: ignore[arg-type]
        )

    assert exc_info.value.code == "TOKEN_MISSING_SESSION"


@pytest.mark.asyncio
async def test_get_current_user_rejects_disabled_user() -> None:
    user = make_user(status=UserStatus.DISABLED)
    token = await create_access_token(
        {
            "sub": "alice",
            "uid": user.id,
            "role": "user",
            "sid": "session-1",
        }
    )

    with pytest.raises(UnauthorizedError) as exc_info:
        await dependencies.get_current_user(
            request=make_request(),  # type: ignore[arg-type]
            authorization=f"Bearer {token}",
            db=_FakeAuthDb((user, make_session())),  # type: ignore[arg-type]
        )

    assert exc_info.value.code == "ACCOUNT_DISABLED"


@pytest.mark.asyncio
async def test_authenticate_active_user_session_rejects_revoked_session() -> None:
    user = make_user()
    db = _FakeAuthDb((user, make_session(revoked_at=datetime.now(timezone.utc))))

    with pytest.raises(UnauthorizedError) as exc_info:
        await auth_service.authenticate_active_user_session(
            db=db,  # type: ignore[arg-type]
            account="alice",
            session_id="session-1",
        )

    assert exc_info.value.code == "AUTH_SESSION_REVOKED"


@pytest.mark.asyncio
async def test_authenticate_active_user_session_rejects_expired_session() -> None:
    user = make_user()
    db = _FakeAuthDb((user, make_session(expires_at=datetime.now(timezone.utc) - timedelta(seconds=1))))

    with pytest.raises(UnauthorizedError) as exc_info:
        await auth_service.authenticate_active_user_session(
            db=db,  # type: ignore[arg-type]
            account="alice",
            session_id="session-1",
        )

    assert exc_info.value.code == "AUTH_SESSION_EXPIRED"


@pytest.mark.asyncio
async def test_authenticate_active_user_session_returns_active_user() -> None:
    user = make_user()
    db = _FakeAuthDb((user, make_session()))

    result = await auth_service.authenticate_active_user_session(
        db=db,  # type: ignore[arg-type]
        account="alice",
        session_id="session-1",
    )

    assert result is user


@pytest.mark.asyncio
async def test_get_current_user_without_session_hold_releases_db_before_returning(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = make_user()
    lifecycle: list[str] = []

    class TrackingSessionContext:
        async def __aenter__(self) -> object:
            lifecycle.append("enter")
            return object()

        async def __aexit__(self, *args: object) -> None:
            lifecycle.append("exit")

    async def fake_authenticate(*, db, account, session_id):  # type: ignore[no-untyped-def]
        lifecycle.append("authenticate")
        return user

    monkeypatch.setattr(dependencies, "AsyncSessionLocal", lambda: TrackingSessionContext())
    monkeypatch.setattr(dependencies, "authenticate_active_user_session", fake_authenticate)

    token = await create_access_token(
        {"sub": "alice", "uid": user.id, "role": "user", "sid": "session-sse"}
    )

    resolved = await dependencies.get_current_user_without_session_hold(
        request=make_request(),  # type: ignore[arg-type]
        authorization=f"Bearer {token}",
    )

    assert resolved is user
    assert lifecycle == ["enter", "authenticate", "exit"]


def test_sse_stream_route_does_not_hold_get_async_db_dependency() -> None:
    from app.db.database import get_async_db

    sse_route = next(
        route for route in api_router.routes if getattr(route, "path", None) == "/aichat/events/stream"
    )
    dependant = getattr(sse_route, "dependant")

    def collect_calls(dep: object) -> set[object]:
        calls = {getattr(dep, "call", None)}
        for child in getattr(dep, "dependencies", ()):
            calls.update(collect_calls(child))
        return calls

    all_calls = collect_calls(dependant)
    assert dependencies.get_current_user_without_session_hold in all_calls
    assert get_async_db not in all_calls
