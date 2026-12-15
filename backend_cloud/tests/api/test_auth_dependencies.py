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


@pytest.mark.asyncio
async def test_get_current_user_validates_access_session(monkeypatch: pytest.MonkeyPatch) -> None:
    user = make_user()
    calls: list[tuple[int, str]] = []

    async def fake_get_user_by_account(*, db, account):  # type: ignore[no-untyped-def]
        assert account == "alice"
        return user

    async def fake_validate_access_session(*, db, user, session_id):  # type: ignore[no-untyped-def]
        calls.append((user.id, session_id))
        return make_session()

    monkeypatch.setattr(dependencies, "get_user_by_account", fake_get_user_by_account)
    monkeypatch.setattr(dependencies, "validate_access_session", fake_validate_access_session)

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
    assert calls == [(user.id, "session-1")]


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
async def test_get_current_user_rejects_disabled_user(monkeypatch: pytest.MonkeyPatch) -> None:
    user = make_user(status=UserStatus.DISABLED)

    async def fake_get_user_by_account(*, db, account):  # type: ignore[no-untyped-def]
        return user

    monkeypatch.setattr(dependencies, "get_user_by_account", fake_get_user_by_account)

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
            db=object(),  # type: ignore[arg-type]
        )

    assert exc_info.value.code == "ACCOUNT_DISABLED"


@pytest.mark.asyncio
async def test_validate_access_session_rejects_revoked_session(monkeypatch: pytest.MonkeyPatch) -> None:
    user = make_user()

    async def fake_get_session_by_sid(*, db, user_id, session_id):  # type: ignore[no-untyped-def]
        return make_session(revoked_at=datetime.now(timezone.utc))

    monkeypatch.setattr(auth_service, "_get_session_by_sid", fake_get_session_by_sid)

    with pytest.raises(UnauthorizedError) as exc_info:
        await auth_service.validate_access_session(
            db=object(),  # type: ignore[arg-type]
            user=user,  # type: ignore[arg-type]
            session_id="session-1",
        )

    assert exc_info.value.code == "AUTH_SESSION_REVOKED"


@pytest.mark.asyncio
async def test_validate_access_session_rejects_expired_session(monkeypatch: pytest.MonkeyPatch) -> None:
    user = make_user()

    async def fake_get_session_by_sid(*, db, user_id, session_id):  # type: ignore[no-untyped-def]
        return make_session(expires_at=datetime.now(timezone.utc) - timedelta(seconds=1))

    monkeypatch.setattr(auth_service, "_get_session_by_sid", fake_get_session_by_sid)

    with pytest.raises(UnauthorizedError) as exc_info:
        await auth_service.validate_access_session(
            db=object(),  # type: ignore[arg-type]
            user=user,  # type: ignore[arg-type]
            session_id="session-1",
        )

    assert exc_info.value.code == "AUTH_SESSION_EXPIRED"


@pytest.mark.asyncio
async def test_validate_access_session_returns_active_session(monkeypatch: pytest.MonkeyPatch) -> None:
    user = make_user()
    session = make_session()

    async def fake_get_session_by_sid(*, db, user_id, session_id):  # type: ignore[no-untyped-def]
        return session

    monkeypatch.setattr(auth_service, "_get_session_by_sid", fake_get_session_by_sid)

    result = await auth_service.validate_access_session(
        db=object(),  # type: ignore[arg-type]
        user=user,  # type: ignore[arg-type]
        session_id="session-1",
    )

    assert result is session
