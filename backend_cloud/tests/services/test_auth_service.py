from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import Response

from app.core.errors import UnauthorizedError, ValidationError
from app.core.security import hash_password, hash_token, pwd_context, verify_password, verify_token
from app.db.database import import_models
from app.models.auth import UserSession
from app.models.enums import UserGender, UserStatus
from app.services import auth_service


import_models()


def test_password_hashing_accepts_only_pbkdf2() -> None:
    password_hash = hash_password("correct-horse-battery-staple")

    assert password_hash.startswith("$pbkdf2-sha256$")
    assert verify_password("correct-horse-battery-staple", password_hash) is True
    assert verify_password("wrong-password", password_hash) is False
    assert pwd_context.schemes() == ("pbkdf2_sha256",)
    assert pwd_context.identify("$2b$12$" + "a" * 53) is None


class FakeDb:
    def __init__(self, *, rowcount: int = 0) -> None:
        self.added: object | None = None
        self.commit_count = 0
        self.rollback_count = 0
        self.refresh_count = 0
        self.executed: list[object] = []
        self.rowcount = rowcount

    def add(self, value: object) -> None:
        self.added = value

    async def execute(self, statement: object) -> SimpleNamespace:
        self.executed.append(statement)
        return SimpleNamespace(rowcount=self.rowcount)

    async def commit(self) -> None:
        self.commit_count += 1

    async def rollback(self) -> None:
        self.rollback_count += 1

    async def refresh(self, value: object) -> None:
        self.refresh_count += 1


def make_user(**overrides: object) -> SimpleNamespace:
    values = {
        "id": 1,
        "account": "alice",
        "role_type": "user",
        "password_hash": "hashed",
        "password_reset_question": None,
        "password_reset_answer_hash": None,
        "status": UserStatus.ACTIVE,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def make_request(**headers: str) -> SimpleNamespace:
    return SimpleNamespace(
        headers=headers,
        client=SimpleNamespace(host="127.0.0.1"),
    )


async def skip_cleanup(*args: object, **kwargs: object) -> int:
    return 0


@pytest.mark.asyncio
async def test_issue_auth_session_persists_refresh_hash_and_sets_cookies(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(auth_service, "cleanup_auth_sessions_if_due", skip_cleanup)
    db = FakeDb()
    response = Response()
    user = make_user()
    request = make_request(**{"user-agent": "pytest", "x-forwarded-for": "203.0.113.8, 10.0.0.1"})

    tokens = await auth_service.issue_auth_session(
        db=db,  # type: ignore[arg-type]
        response=response,
        user=user,  # type: ignore[arg-type]
        request=request,  # type: ignore[arg-type]
    )

    session = db.added
    assert isinstance(session, UserSession)
    assert db.commit_count == 1
    assert db.refresh_count == 1
    assert session.user_id == user.id
    assert user.last_login_at is not None
    assert session.user_agent == "pytest"
    assert session.ip_address == "203.0.113.8"
    assert session.refresh_token_hash == hash_token(tokens.refresh_token)
    assert session.refresh_token_hash != tokens.refresh_token

    access_payload = await verify_token(tokens.access_token, token_type="access")
    refresh_payload = await verify_token(tokens.refresh_token, token_type="refresh")
    assert access_payload["sid"] == session.session_id
    assert isinstance(access_payload["jti"], str)
    assert refresh_payload["sid"] == session.session_id
    assert refresh_payload["jti"] == session.refresh_jti
    assert any(name == b"set-cookie" and b"access_token=" in value for name, value in response.raw_headers)
    assert any(name == b"set-cookie" and b"refresh_token=" in value for name, value in response.raw_headers)


@pytest.mark.asyncio
async def test_refresh_auth_session_rotates_refresh_token_and_revokes_reuse(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(auth_service, "cleanup_auth_sessions_if_due", skip_cleanup)
    db = FakeDb()
    user = make_user()
    initial = await auth_service.issue_auth_session(
        db=db,  # type: ignore[arg-type]
        response=Response(),
        user=user,  # type: ignore[arg-type]
    )
    session = db.added
    assert isinstance(session, UserSession)
    old_hash = session.refresh_token_hash
    old_jti = session.refresh_jti

    async def fake_get_user_by_account(*, db, account):  # type: ignore[no-untyped-def]
        assert account == user.account
        return user

    async def fake_get_session_by_sid(*, db, user_id, session_id, for_update=False):  # type: ignore[no-untyped-def]
        assert user_id == user.id
        assert session_id == session.session_id
        assert for_update is True
        return session

    monkeypatch.setattr(auth_service, "get_user_by_account", fake_get_user_by_account)
    monkeypatch.setattr(auth_service, "_get_session_by_sid", fake_get_session_by_sid)

    response = Response()
    _, rotated = await auth_service.refresh_auth_session(
        db=db,  # type: ignore[arg-type]
        response=response,
        refresh_token=initial.refresh_token,
        request=make_request(**{"x-forwarded-for": "198.51.100.10"}),  # type: ignore[arg-type]
    )

    assert rotated.refresh_token != initial.refresh_token
    assert session.refresh_jti != old_jti
    assert session.refresh_token_hash != old_hash
    assert session.refresh_token_hash == hash_token(rotated.refresh_token)
    assert session.last_used_at is not None
    assert session.ip_address == "198.51.100.10"
    assert db.refresh_count == 2

    with pytest.raises(UnauthorizedError) as exc_info:
        await auth_service.refresh_auth_session(
            db=db,  # type: ignore[arg-type]
            response=Response(),
            refresh_token=initial.refresh_token,
        )

    assert exc_info.value.code == "REFRESH_TOKEN_REUSED"
    assert session.revoked_at is not None


@pytest.mark.asyncio
async def test_login_user_rejects_disabled_account(monkeypatch: pytest.MonkeyPatch) -> None:
    user = make_user(status=UserStatus.DISABLED)

    async def fake_get_user_by_account(*, db, account):  # type: ignore[no-untyped-def]
        return user

    monkeypatch.setattr(auth_service, "get_user_by_account", fake_get_user_by_account)
    monkeypatch.setattr(auth_service, "verify_password", lambda plain, hashed: True)

    with pytest.raises(UnauthorizedError) as exc_info:
        await auth_service.login_user(FakeDb(), account="alice", password="secret")  # type: ignore[arg-type]

    assert exc_info.value.code == "ACCOUNT_DISABLED"


@pytest.mark.asyncio
async def test_get_user_password_reset_question_returns_configured_question(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = make_user(
        password_reset_question="你的第一只桌宠叫什么？",
        password_reset_answer_hash=hash_password("haru"),
    )

    async def fake_get_user_by_account(*, db, account):  # type: ignore[no-untyped-def]
        assert account == "alice"
        return user

    monkeypatch.setattr(auth_service, "get_user_by_account", fake_get_user_by_account)

    account, question = await auth_service.get_user_password_reset_question(
        db=FakeDb(),  # type: ignore[arg-type]
        account=" alice ",
    )

    assert account == "alice"
    assert question == "你的第一只桌宠叫什么？"


@pytest.mark.asyncio
async def test_get_user_password_reset_question_rejects_unconfigured_account(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = make_user()

    async def fake_get_user_by_account(*, db, account):  # type: ignore[no-untyped-def]
        return user

    monkeypatch.setattr(auth_service, "get_user_by_account", fake_get_user_by_account)

    with pytest.raises(ValidationError) as exc_info:
        await auth_service.get_user_password_reset_question(
            db=FakeDb(),  # type: ignore[arg-type]
            account="alice",
        )

    assert exc_info.value.code == "PASSWORD_RESET_NOT_CONFIGURED"


@pytest.mark.asyncio
async def test_reset_user_password_updates_hash_and_revokes_sessions(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(auth_service, "cleanup_auth_sessions_if_due", skip_cleanup)
    db = FakeDb(rowcount=2)
    user = make_user(
        password_hash=hash_password("old-password"),
        password_reset_question="你的第一只桌宠叫什么？",
        password_reset_answer_hash=hash_password("haru"),
    )

    async def fake_get_user_by_account(*, db, account):  # type: ignore[no-untyped-def]
        assert account == "alice"
        return user

    monkeypatch.setattr(auth_service, "get_user_by_account", fake_get_user_by_account)

    changed_user = await auth_service.reset_user_password(
        db=db,  # type: ignore[arg-type]
        account="alice",
        password_reset_answer=" haru ",
        new_password="new-password",
        confirm_password="new-password",
    )

    assert changed_user is user
    assert verify_password("new-password", user.password_hash)
    assert not verify_password("old-password", user.password_hash)
    assert db.commit_count == 1
    assert len(db.executed) == 1
    assert "UPDATE user_sessions" in str(db.executed[0])


@pytest.mark.asyncio
async def test_reset_user_password_rejects_wrong_security_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = FakeDb()
    user = make_user(
        password_hash=hash_password("old-password"),
        password_reset_question="你的第一只桌宠叫什么？",
        password_reset_answer_hash=hash_password("haru"),
    )

    async def fake_get_user_by_account(*, db, account):  # type: ignore[no-untyped-def]
        return user

    monkeypatch.setattr(auth_service, "get_user_by_account", fake_get_user_by_account)

    with pytest.raises(UnauthorizedError) as exc_info:
        await auth_service.reset_user_password(
            db=db,  # type: ignore[arg-type]
            account="alice",
            password_reset_answer="miku",
            new_password="new-password",
            confirm_password="new-password",
        )

    assert exc_info.value.code == "INVALID_PASSWORD_RESET_ANSWER"
    assert verify_password("old-password", user.password_hash)
    assert db.executed == []
    assert db.commit_count == 0


@pytest.mark.asyncio
async def test_update_user_password_reset_security_requires_current_password() -> None:
    db = FakeDb()
    user = make_user(password_hash=hash_password("old-password"))

    with pytest.raises(UnauthorizedError) as exc_info:
        await auth_service.update_user_password_reset_security(
            db=db,  # type: ignore[arg-type]
            user=user,  # type: ignore[arg-type]
            current_password="wrong-password",
            password_reset_question="你的第一只桌宠叫什么？",
            password_reset_answer="haru",
        )

    assert exc_info.value.code == "INVALID_CURRENT_PASSWORD"
    assert user.password_reset_question is None
    assert user.password_reset_answer_hash is None
    assert db.commit_count == 0


@pytest.mark.asyncio
async def test_update_user_password_reset_security_updates_question_and_answer_hash() -> None:
    db = FakeDb()
    user = make_user(password_hash=hash_password("old-password"))

    updated_user = await auth_service.update_user_password_reset_security(
        db=db,  # type: ignore[arg-type]
        user=user,  # type: ignore[arg-type]
        current_password="old-password",
        password_reset_question=" 你的第一只桌宠叫什么？ ",
        password_reset_answer=" haru ",
    )

    assert updated_user is user
    assert user.password_reset_question == "你的第一只桌宠叫什么？"
    assert user.password_reset_answer_hash is not None
    assert verify_password("haru", user.password_reset_answer_hash)
    assert db.commit_count == 1
    assert db.refresh_count == 1


@pytest.mark.asyncio
async def test_change_user_password_updates_hash_and_revokes_sessions(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(auth_service, "cleanup_auth_sessions_if_due", skip_cleanup)
    db = FakeDb(rowcount=2)
    user = make_user(password_hash=hash_password("old-password"))

    changed_user = await auth_service.change_user_password(
        db=db,  # type: ignore[arg-type]
        user=user,  # type: ignore[arg-type]
        current_password="old-password",
        new_password="new-password",
        confirm_password="new-password",
    )

    assert changed_user is user
    assert verify_password("new-password", user.password_hash)
    assert not verify_password("old-password", user.password_hash)
    assert db.commit_count == 1
    assert len(db.executed) == 1
    sql = str(db.executed[0])
    assert "UPDATE user_sessions" in sql
    assert "revoked_at" in sql


@pytest.mark.asyncio
async def test_change_user_password_rejects_wrong_current_password() -> None:
    db = FakeDb()
    user = make_user(password_hash=hash_password("old-password"))

    with pytest.raises(UnauthorizedError) as exc_info:
        await auth_service.change_user_password(
            db=db,  # type: ignore[arg-type]
            user=user,  # type: ignore[arg-type]
            current_password="wrong-password",
            new_password="new-password",
            confirm_password="new-password",
        )

    assert exc_info.value.code == "INVALID_CURRENT_PASSWORD"
    assert db.executed == []
    assert db.commit_count == 0


@pytest.mark.asyncio
async def test_change_user_password_rejects_unchanged_password() -> None:
    db = FakeDb()
    user = make_user(password_hash=hash_password("old-password"))

    with pytest.raises(ValidationError) as exc_info:
        await auth_service.change_user_password(
            db=db,  # type: ignore[arg-type]
            user=user,  # type: ignore[arg-type]
            current_password="old-password",
            new_password="old-password",
            confirm_password="old-password",
        )

    assert exc_info.value.code == "PASSWORD_UNCHANGED"
    assert db.executed == []
    assert db.commit_count == 0


@pytest.mark.asyncio
async def test_update_user_profile_updates_nickname_only() -> None:
    db = FakeDb()
    user = make_user(nickname="Old", avatar_url=None)

    updated_user = await auth_service.update_user_profile(
        db=db,  # type: ignore[arg-type]
        user=user,  # type: ignore[arg-type]
        nickname="New name",
    )

    assert updated_user is user
    assert user.nickname == "New name"
    assert user.avatar_url is None
    assert db.commit_count == 1
    assert db.refresh_count == 1


@pytest.mark.asyncio
@pytest.mark.asyncio
async def test_update_user_profile_updates_gender_and_birthday() -> None:
    db = FakeDb()
    user = make_user(nickname="Old", gender=None, birthday=None)

    updated_user = await auth_service.update_user_profile(
        db=db,  # type: ignore[arg-type]
        user=user,  # type: ignore[arg-type]
        nickname="Old",
        gender=UserGender.MALE,
        birthday=date(1998, 7, 12),
    )

    assert updated_user is user
    assert user.gender == UserGender.MALE
    assert user.birthday == date(1998, 7, 12)
    assert db.commit_count == 1


@pytest.mark.asyncio
async def test_update_user_profile_clears_nickname() -> None:
    db = FakeDb()
    user = make_user(nickname="Old", avatar_url="https://example.com/avatar.png")

    updated_user = await auth_service.update_user_profile(
        db=db,  # type: ignore[arg-type]
        user=user,  # type: ignore[arg-type]
        nickname=None,
    )

    assert updated_user is user
    assert user.nickname is None
    assert user.avatar_url == "https://example.com/avatar.png"
    assert db.refresh_count == 1
    assert db.commit_count == 1


@pytest.mark.asyncio
async def test_issue_auth_session_triggers_opportunistic_cleanup(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb()
    calls: list[FakeDb] = []

    async def fake_cleanup(db, **kwargs):  # type: ignore[no-untyped-def]
        calls.append(db)
        return 0

    monkeypatch.setattr(auth_service, "cleanup_auth_sessions_if_due", fake_cleanup)

    await auth_service.issue_auth_session(
        db=db,  # type: ignore[arg-type]
        response=Response(),
        user=make_user(),  # type: ignore[arg-type]
    )

    assert calls == [db]


@pytest.mark.asyncio
async def test_cleanup_auth_sessions_deletes_expired_and_old_revoked_sessions() -> None:
    db = FakeDb(rowcount=3)
    now = datetime(2026, 6, 19, 12, 0, tzinfo=timezone.utc)

    deleted = await auth_service.cleanup_auth_sessions(
        db,  # type: ignore[arg-type]
        now=now,
        revoked_retention_days=30,
    )

    assert deleted == 3
    assert db.commit_count == 1
    assert len(db.executed) == 1
    sql = str(db.executed[0])
    assert "DELETE FROM user_sessions" in sql
    assert "expires_at" in sql
    assert "revoked_at" in sql


@pytest.mark.asyncio
async def test_cleanup_auth_sessions_if_due_throttles(monkeypatch: pytest.MonkeyPatch) -> None:
    db = FakeDb()
    now = datetime(2026, 6, 19, 12, 0, tzinfo=timezone.utc)
    calls: list[datetime] = []

    async def fake_cleanup(db, *, now, revoked_retention_days):  # type: ignore[no-untyped-def]
        calls.append(now)
        return 4

    monkeypatch.setattr(auth_service, "_last_auth_session_cleanup_at", None)
    monkeypatch.setattr(auth_service, "cleanup_auth_sessions", fake_cleanup)

    first = await auth_service.cleanup_auth_sessions_if_due(db, now=now)  # type: ignore[arg-type]
    second = await auth_service.cleanup_auth_sessions_if_due(
        db,  # type: ignore[arg-type]
        now=now + timedelta(hours=1),
    )
    third = await auth_service.cleanup_auth_sessions_if_due(
        db,  # type: ignore[arg-type]
        now=now + timedelta(hours=7),
    )

    assert first == 4
    assert second == 0
    assert third == 4
    assert calls == [now, now + timedelta(hours=7)]


@pytest.mark.asyncio
async def test_auth_refresh_endpoint_clears_cookies_and_preserves_trace_id_on_app_error() -> None:
    import httpx
    import main as main_module
    from app.db.database import get_async_db

    async def override_db():
        yield FakeDb()

    main_module.app.dependency_overrides[get_async_db] = override_db
    try:
        transport = httpx.ASGITransport(app=main_module.app)
        async with httpx.AsyncClient(
            transport=transport,
            base_url="http://testserver",
            cookies={"access_token": "stale-a", "refresh_token": "invalid-r"},
        ) as client:
            resp = await client.post(
                "/api/auth/refresh",
                headers={"X-Trace-Id": "trace-refresh-clear-01"},
            )
    finally:
        main_module.app.dependency_overrides.pop(get_async_db, None)

    assert resp.status_code == 401
    body = resp.json()
    assert body["success"] is False
    assert body["meta"]["trace_id"] == "trace-refresh-clear-01"
    assert resp.headers.get("x-trace-id") == "trace-refresh-clear-01"
    set_cookies = resp.headers.get_list("set-cookie")
    assert any("access_token=" in header and "max-age=0" in header.lower() for header in set_cookies)
    assert any("refresh_token=" in header and "max-age=0" in header.lower() for header in set_cookies)
