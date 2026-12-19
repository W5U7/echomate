from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi import Response
from starlette.requests import Request

from app.api.v1 import login as login_api
from app.core import security
from app.core.errors import UnauthorizedError
from app.schemas.login_model import (
    ChangePasswordRequest,
    LoginRequest,
    PasswordResetConfirmRequest,
    RegisterRequest,
)
from app.services.auth_service import AuthTokens


def _make_request(headers: dict[str, str] | None = None, cookies: dict[str, str] | None = None) -> Request:
    raw_headers: list[tuple[bytes, bytes]] = []
    for k, v in (headers or {}).items():
        raw_headers.append((k.lower().encode("latin-1"), v.encode("latin-1")))
    if cookies:
        cookie_str = "; ".join(f"{k}={v}" for k, v in cookies.items())
        raw_headers.append((b"cookie", cookie_str.encode("latin-1")))
    return Request({"type": "http", "method": "POST", "path": "/api/auth/login", "headers": raw_headers})


def _fake_user() -> SimpleNamespace:
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id=42,
        account="desktop_tester",
        nickname="Desktop Tester",
        gender=None,
        birthday=None,
        avatar_url=None,
        last_login_at=now,
        created_at=now,
        updated_at=now,
    )


@pytest.mark.asyncio
async def test_login_emits_bearer_headers_only_when_opted_in(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _fake_user()
    seen_set_cookies: list[bool] = []

    async def fake_login_user(**kwargs: object) -> SimpleNamespace:
        return user

    async def fake_issue_auth_session(**kwargs: object) -> AuthTokens:
        set_cookies = bool(kwargs.get("set_cookies", True))
        seen_set_cookies.append(set_cookies)
        if set_cookies:
            security.set_auth_cookies(
                kwargs["response"],  # type: ignore[arg-type]
                access_token="access-tok-1",
                refresh_token="refresh-tok-1",
            )
        return AuthTokens(access_token="access-tok-1", refresh_token="refresh-tok-1")

    monkeypatch.setattr(login_api, "login_user", fake_login_user)
    monkeypatch.setattr(login_api, "issue_auth_session", fake_issue_auth_session)

    # 1. Standard browser login emits cookies and does NOT expose bearer token headers.
    browser_response = Response()
    await login_api.login_for_access_token(
        login_data=LoginRequest(account="desktop_tester", password="Password123"),
        request=_make_request(),
        response=browser_response,
        db=object(),  # type: ignore[arg-type]
    )
    assert login_api.ACCESS_TOKEN_HEADER not in browser_response.headers
    assert login_api.REFRESH_TOKEN_HEADER not in browser_response.headers
    assert len(browser_response.headers.getlist("set-cookie")) == 2

    # 2. Desktop opt-in login returns tokens in headers, keeps JSON shape, and omits Set-Cookie.
    desktop_response = Response()
    payload = await login_api.login_for_access_token(
        login_data=LoginRequest(account="desktop_tester", password="Password123"),
        request=_make_request(headers={login_api.AUTH_TRANSPORT_HEADER: "bearer"}),
        response=desktop_response,
        db=object(),  # type: ignore[arg-type]
    )
    assert payload["success"] is True
    assert set(payload["data"].model_dump().keys()) == {"result", "user"}
    assert desktop_response.headers[login_api.ACCESS_TOKEN_HEADER] == "access-tok-1"
    assert desktop_response.headers[login_api.REFRESH_TOKEN_HEADER] == "refresh-tok-1"
    assert desktop_response.headers["Cache-Control"] == "no-store"
    assert desktop_response.headers.getlist("set-cookie") == []
    assert seen_set_cookies == [True, False]


@pytest.mark.asyncio
async def test_refresh_and_logout_accept_refresh_token_header_without_cookies(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _fake_user()
    seen_refresh_tokens: list[str | None] = []
    seen_revoked_tokens: list[str | None] = []
    seen_set_cookies: list[bool] = []

    async def fake_refresh_auth_session(**kwargs: object):
        seen_refresh_tokens.append(kwargs["refresh_token"])  # type: ignore[arg-type]
        set_cookies = bool(kwargs.get("set_cookies", True))
        seen_set_cookies.append(set_cookies)
        if set_cookies:
            security.set_auth_cookies(
                kwargs["response"],  # type: ignore[arg-type]
                access_token="access-tok-2",
                refresh_token="refresh-tok-2",
            )
        return user, AuthTokens(access_token="access-tok-2", refresh_token="refresh-tok-2")

    async def fake_revoke_auth_session(**kwargs: object) -> None:
        seen_revoked_tokens.append(kwargs["refresh_token"])  # type: ignore[arg-type]

    monkeypatch.setattr(login_api, "refresh_auth_session", fake_refresh_auth_session)
    monkeypatch.setattr(login_api, "revoke_auth_session", fake_revoke_auth_session)

    # Header takes precedence over stale Cookie when both are present (matching dependencies.py).
    refresh_response = Response()
    await login_api.refresh_access_token(
        request=_make_request(
            headers={
                login_api.AUTH_TRANSPORT_HEADER: "bearer",
                login_api.REFRESH_TOKEN_HEADER: "refresh-header-wins",
            },
            cookies={"refresh_token": "refresh-stale-cookie"},
        ),
        response=refresh_response,
        db=object(),  # type: ignore[arg-type]
    )
    assert seen_refresh_tokens == ["refresh-header-wins"]
    assert seen_set_cookies == [False]
    assert refresh_response.headers[login_api.ACCESS_TOKEN_HEADER] == "access-tok-2"
    assert refresh_response.headers[login_api.REFRESH_TOKEN_HEADER] == "refresh-tok-2"
    assert refresh_response.headers.getlist("set-cookie") == []

    # Cookie fallback still works when header is absent.
    cookie_refresh_response = Response()
    await login_api.refresh_access_token(
        request=_make_request(cookies={"refresh_token": "refresh-cookie-only"}),
        response=cookie_refresh_response,
        db=object(),  # type: ignore[arg-type]
    )
    assert seen_refresh_tokens[-1] == "refresh-cookie-only"
    assert seen_set_cookies[-1] is True
    assert len(cookie_refresh_response.headers.getlist("set-cookie")) == 2

    # Bearer logout revokes header token and emits no Set-Cookie clear headers.
    logout_response = Response()
    await login_api.logout(
        request=_make_request(
            headers={
                login_api.AUTH_TRANSPORT_HEADER: "bearer",
                login_api.REFRESH_TOKEN_HEADER: "refresh-tok-2",
            },
            cookies={"refresh_token": "stale-cookie"},
        ),
        response=logout_response,
        db=object(),  # type: ignore[arg-type]
    )
    assert seen_revoked_tokens == ["refresh-tok-2"]
    assert logout_response.headers.getlist("set-cookie") == []


@pytest.mark.asyncio
async def test_bearer_register_refresh_error_and_password_endpoints_omit_set_cookie(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = _fake_user()

    async def fake_register_user(**kwargs: object) -> SimpleNamespace:
        return user

    async def fake_issue_auth_session(**kwargs: object) -> AuthTokens:
        if kwargs.get("set_cookies", True):
            security.set_auth_cookies(
                kwargs["response"],  # type: ignore[arg-type]
                access_token="reg-acc",
                refresh_token="reg-ref",
            )
        return AuthTokens(access_token="reg-acc", refresh_token="reg-ref")

    async def fake_refresh_fail(**kwargs: object):
        raise UnauthorizedError("expired")

    async def fake_noop(**kwargs: object) -> SimpleNamespace:
        return user

    monkeypatch.setattr(login_api, "register_user", fake_register_user)
    monkeypatch.setattr(login_api, "issue_auth_session", fake_issue_auth_session)
    monkeypatch.setattr(login_api, "refresh_auth_session", fake_refresh_fail)
    monkeypatch.setattr(login_api, "change_user_password", fake_noop)
    monkeypatch.setattr(login_api, "reset_user_password", fake_noop)

    register_response = Response()
    await login_api.register_account(
        register_data=RegisterRequest(
            account="desktop_tester",
            password="Password123",
            confirm_password="Password123",
            password_reset_question="pet name?",
            password_reset_answer="mimi",
            nickname="Desktop Tester",
            gender="prefer_not_to_say",
            birthday="2000-01-01",
        ),
        request=_make_request(headers={login_api.AUTH_TRANSPORT_HEADER: "bearer"}),
        response=register_response,
        db=object(),  # type: ignore[arg-type]
    )
    assert register_response.headers[login_api.ACCESS_TOKEN_HEADER] == "reg-acc"
    assert register_response.headers[login_api.REFRESH_TOKEN_HEADER] == "reg-ref"
    assert register_response.headers.getlist("set-cookie") == []

    bearer_refresh_err = await login_api.refresh_access_token(
        request=_make_request(headers={login_api.AUTH_TRANSPORT_HEADER: "bearer"}),
        response=Response(),
        db=object(),  # type: ignore[arg-type]
    )
    assert bearer_refresh_err.status_code == 401
    assert bearer_refresh_err.headers.getlist("set-cookie") == []

    browser_refresh_err = await login_api.refresh_access_token(
        request=_make_request(),
        response=Response(),
        db=object(),  # type: ignore[arg-type]
    )
    assert browser_refresh_err.status_code == 401
    assert len(browser_refresh_err.headers.getlist("set-cookie")) == 2

    change_pw_response = Response()
    await login_api.change_password(
        password_data=ChangePasswordRequest(
            current_password="Password123",
            new_password="NewPassword123",
            confirm_password="NewPassword123",
        ),
        request=_make_request(headers={login_api.AUTH_TRANSPORT_HEADER: "bearer"}),
        response=change_pw_response,
        current_user=user,  # type: ignore[arg-type]
        db=object(),  # type: ignore[arg-type]
    )
    assert change_pw_response.headers.getlist("set-cookie") == []

    reset_pw_response = Response()
    await login_api.confirm_password_reset(
        reset_data=PasswordResetConfirmRequest(
            account="desktop_tester",
            password_reset_answer="mimi",
            new_password="NewPassword123",
            confirm_password="NewPassword123",
        ),
        request=_make_request(headers={login_api.AUTH_TRANSPORT_HEADER: "bearer"}),
        response=reset_pw_response,
        db=object(),  # type: ignore[arg-type]
    )
    assert reset_pw_response.headers.getlist("set-cookie") == []


def test_set_auth_cookies_respects_cookie_secure_override(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(security.settings, "ENV", "production")
    monkeypatch.setattr(security.settings, "COOKIE_SECURE", False)

    response = Response()
    security.set_auth_cookies(response, access_token="a", refresh_token="r")
    set_cookie_headers = response.headers.getlist("set-cookie")
    assert len(set_cookie_headers) == 2
    assert all("secure" not in header.lower() for header in set_cookie_headers)


@pytest.mark.asyncio
async def test_auth_service_issue_and_refresh_omit_cookies_when_set_cookies_false(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.models.auth import UserSession
    from app.models.enums import UserStatus
    from app.services import auth_service

    class _FakeDb:
        def __init__(self) -> None:
            self.added: list[object] = []

        def add(self, value: object) -> None:
            self.added.append(value)

        async def commit(self) -> None:
            return None

        async def refresh(self, _value: object) -> None:
            return None

    async def _skip_cleanup(*_args: object, **_kwargs: object) -> int:
        return 0

    user = SimpleNamespace(
        id=42,
        account="desktop_tester",
        role_type="user",
        status=UserStatus.ACTIVE,
        last_login_at=None,
    )
    db = _FakeDb()
    monkeypatch.setattr(auth_service, "cleanup_auth_sessions_if_due", _skip_cleanup)

    issue_response = Response()
    issued = await auth_service.issue_auth_session(
        db=db,  # type: ignore[arg-type]
        response=issue_response,
        user=user,  # type: ignore[arg-type]
        set_cookies=False,
    )
    assert issue_response.headers.getlist("set-cookie") == []
    assert len(db.added) == 1
    session = db.added[0]
    assert isinstance(session, UserSession)

    async def _fake_get_user_by_account(*, db: object, account: str) -> SimpleNamespace:
        assert account == "desktop_tester"
        return user

    async def _fake_get_session_by_sid(**_kwargs: object) -> UserSession:
        return session

    monkeypatch.setattr(auth_service, "get_user_by_account", _fake_get_user_by_account)
    monkeypatch.setattr(auth_service, "_get_session_by_sid", _fake_get_session_by_sid)

    refresh_response = Response()
    refreshed_user, rotated = await auth_service.refresh_auth_session(
        db=db,  # type: ignore[arg-type]
        response=refresh_response,
        refresh_token=issued.refresh_token,
        set_cookies=False,
    )
    assert refreshed_user is user
    assert rotated.access_token != issued.access_token
    assert rotated.refresh_token != issued.refresh_token
    assert refresh_response.headers.getlist("set-cookie") == []
