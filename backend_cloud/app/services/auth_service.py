from __future__ import annotations

import asyncio
import logging
from datetime import date, datetime, timedelta, timezone
from typing import NamedTuple

from fastapi import Request, Response
from sqlalchemy import and_, delete, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth_policy import ACCOUNT_PATTERN, birthday_policy_message, violates_password_policy
from app.core.errors import ConflictError, NotFoundError, UnauthorizedError, ValidationError
from app.core.security import (
    TokenPayload,
    create_access_token,
    create_refresh_token,
    create_token_jti,
    hash_password,
    hash_token,
    set_auth_cookies,
    utc_now,
    verify_password,
    verify_token,
)
from app.crud.auth import create_user, get_user_by_account
from app.models.auth import User, UserSession
from app.models.enums import UserGender, UserStatus

_UNSET = object()


AUTH_SESSION_CLEANUP_INTERVAL = timedelta(hours=6)
AUTH_SESSION_REVOKED_RETENTION_DAYS = 30


logger = logging.getLogger(__name__)
_last_auth_session_cleanup_at: datetime | None = None


class AuthTokens(NamedTuple):
    access_token: str
    refresh_token: str


def build_auth_payload(user: User) -> dict[str, str | int]:
    return {"sub": user.account, "role": user.role_type, "uid": user.id}


def ensure_user_active(user: User) -> None:
    status = getattr(user, "status", UserStatus.ACTIVE)
    if status not in (UserStatus.ACTIVE, UserStatus.ACTIVE.value):
        raise UnauthorizedError("账号已被禁用", code="ACCOUNT_DISABLED")


def _validate_password_policy(password: str) -> None:
    if violates_password_policy(password):
        raise ValidationError(
            "密码至少 8 位，且不能为纯数字",
            code="WEAK_PASSWORD",
        )


def _validate_password_confirmation(password: str, confirm_password: str) -> None:
    if password != confirm_password:
        raise ValidationError(
            "两次输入的密码不一致",
            code="PASSWORD_CONFIRMATION_MISMATCH",
        )


def _validate_registration_input(
    *,
    account: str,
    password: str,
    confirm_password: str,
    password_reset_question: str,
    password_reset_answer: str,
    nickname: str | None,
    gender: UserGender,
    birthday: date,
) -> tuple[str, str, str, str, UserGender, date]:
    normalized_account = account.strip()
    if not normalized_account:
        raise ValidationError(
            "账号不能为空",
            code="ACCOUNT_REQUIRED",
        )
    if not ACCOUNT_PATTERN.fullmatch(normalized_account):
        raise ValidationError(
            "账号长度需为 4-32 位，且只能包含字母、数字、下划线或连字符",
            code="INVALID_ACCOUNT_FORMAT",
        )

    if violates_password_policy(password):
        raise ValidationError(
            "密码至少为 8 位，且不能为纯数字",
            code="WEAK_PASSWORD",
        )

    if password != confirm_password:
        raise ValidationError(
            "两次输入的密码不一致",
            code="PASSWORD_CONFIRMATION_MISMATCH",
        )

    normalized_reset_question = password_reset_question.strip()
    if not normalized_reset_question:
        raise ValidationError("密保问题不能为空", code="PASSWORD_RESET_QUESTION_REQUIRED")

    normalized_reset_answer = password_reset_answer.strip()
    if not normalized_reset_answer:
        raise ValidationError("密保答案不能为空", code="PASSWORD_RESET_ANSWER_REQUIRED")

    birthday_error = birthday_policy_message(birthday)
    if birthday_error:
        raise ValidationError(birthday_error, code="INVALID_BIRTHDAY")

    normalized_nickname = nickname.strip() if nickname else normalized_account
    return (
        normalized_account,
        normalized_nickname,
        normalized_reset_question,
        normalized_reset_answer,
        gender,
        birthday,
    )


async def register_user(
    db: AsyncSession,
    *,
    account: str,
    password: str,
    confirm_password: str,
    password_reset_question: str,
    password_reset_answer: str,
    nickname: str | None,
    gender: UserGender,
    birthday: date,
) -> User:
    (
        normalized_account,
        normalized_nickname,
        normalized_reset_question,
        normalized_reset_answer,
        normalized_gender,
        normalized_birthday,
    ) = _validate_registration_input(
        account=account,
        password=password,
        confirm_password=confirm_password,
        password_reset_question=password_reset_question,
        password_reset_answer=password_reset_answer,
        nickname=nickname,
        gender=gender,
        birthday=birthday,
    )

    existing_user = await get_user_by_account(db=db, account=normalized_account)
    if existing_user is not None:
        raise ConflictError(
            "账号已存在",
            code="ACCOUNT_ALREADY_EXISTS",
        )

    password_hash = await asyncio.to_thread(hash_password, password)
    password_reset_answer_hash = await asyncio.to_thread(hash_password, normalized_reset_answer)
    try:
        user = await create_user(
            db,
            account=normalized_account,
            password_hash=password_hash,
            password_reset_question=normalized_reset_question,
            password_reset_answer_hash=password_reset_answer_hash,
            nickname=normalized_nickname,
            gender=normalized_gender,
            birthday=normalized_birthday,
        )
        await db.commit()
        return user
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError(
            "账号已存在",
            code="ACCOUNT_ALREADY_EXISTS",
        ) from exc


async def login_user(db: AsyncSession, account: str, password: str) -> User:
    user = await get_user_by_account(db=db, account=account.strip())
    if user is None or not await asyncio.to_thread(verify_password, password, user.password_hash):
        raise UnauthorizedError("账号或密码错误")
    ensure_user_active(user)
    return user


async def get_user_password_reset_question(*, db: AsyncSession, account: str) -> tuple[str, str]:
    user = await get_user_by_account(db=db, account=account.strip())
    if user is None:
        raise NotFoundError("账号不存在", code="ACCOUNT_NOT_FOUND")
    ensure_user_active(user)
    if not user.password_reset_question or not user.password_reset_answer_hash:
        raise ValidationError("该账号未设置密码找回密保", code="PASSWORD_RESET_NOT_CONFIGURED")
    return user.account, user.password_reset_question


async def reset_user_password(
    *,
    db: AsyncSession,
    account: str,
    password_reset_answer: str,
    new_password: str,
    confirm_password: str,
) -> User:
    user = await get_user_by_account(db=db, account=account.strip())
    if user is None:
        raise NotFoundError("账号不存在", code="ACCOUNT_NOT_FOUND")
    ensure_user_active(user)
    if not user.password_reset_question or not user.password_reset_answer_hash:
        raise ValidationError("该账号未设置密码找回密保", code="PASSWORD_RESET_NOT_CONFIGURED")

    normalized_answer = password_reset_answer.strip()
    if not normalized_answer or not await asyncio.to_thread(
        verify_password, normalized_answer, user.password_reset_answer_hash
    ):
        raise UnauthorizedError("密保答案错误", code="INVALID_PASSWORD_RESET_ANSWER")

    _validate_password_policy(new_password)
    _validate_password_confirmation(new_password, confirm_password)
    if await asyncio.to_thread(verify_password, new_password, user.password_hash):
        raise ValidationError("新密码不能与当前密码相同", code="PASSWORD_UNCHANGED")

    revoke_at = utc_now()
    user.password_hash = await asyncio.to_thread(hash_password, new_password)
    try:
        await _mark_user_sessions_revoked(db=db, user_id=user.id, revoke_at=revoke_at)
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    await cleanup_auth_sessions_if_due(db, now=revoke_at)
    return user


async def update_user_password_reset_security(
    *,
    db: AsyncSession,
    user: User,
    current_password: str,
    password_reset_question: str,
    password_reset_answer: str,
) -> User:
    ensure_user_active(user)
    if not await asyncio.to_thread(verify_password, current_password, user.password_hash):
        raise UnauthorizedError("当前密码错误", code="INVALID_CURRENT_PASSWORD")

    normalized_question = password_reset_question.strip()
    if not normalized_question:
        raise ValidationError("密保问题不能为空", code="PASSWORD_RESET_QUESTION_REQUIRED")

    normalized_answer = password_reset_answer.strip()
    if not normalized_answer:
        raise ValidationError("密保答案不能为空", code="PASSWORD_RESET_ANSWER_REQUIRED")

    user.password_reset_question = normalized_question
    user.password_reset_answer_hash = await asyncio.to_thread(hash_password, normalized_answer)
    try:
        await db.commit()
        await db.refresh(user)
    except Exception:
        await db.rollback()
        raise
    return user


async def change_user_password(
    *,
    db: AsyncSession,
    user: User,
    current_password: str,
    new_password: str,
    confirm_password: str,
) -> User:
    ensure_user_active(user)
    if not await asyncio.to_thread(verify_password, current_password, user.password_hash):
        raise UnauthorizedError("当前密码错误", code="INVALID_CURRENT_PASSWORD")

    _validate_password_policy(new_password)
    _validate_password_confirmation(new_password, confirm_password)
    if await asyncio.to_thread(verify_password, new_password, user.password_hash):
        raise ValidationError("新密码不能与当前密码相同", code="PASSWORD_UNCHANGED")

    revoke_at = utc_now()
    user.password_hash = await asyncio.to_thread(hash_password, new_password)
    try:
        await _mark_user_sessions_revoked(db=db, user_id=user.id, revoke_at=revoke_at)
        await db.commit()
    except Exception:
        await db.rollback()
        raise

    await cleanup_auth_sessions_if_due(db, now=revoke_at)
    return user


async def update_user_profile(
    *,
    db: AsyncSession,
    user: User,
    nickname: str | None,
    gender: UserGender | None | object = _UNSET,
    birthday: date | None | object = _UNSET,
) -> User:
    user.nickname = nickname
    if gender is not _UNSET:
        user.gender = gender
    if birthday is not _UNSET:
        if isinstance(birthday, date):
            birthday_error = birthday_policy_message(birthday)
            if birthday_error:
                raise ValidationError(birthday_error, code="INVALID_BIRTHDAY")
        user.birthday = birthday
    await db.commit()
    await db.refresh(user)
    return user


async def issue_auth_session(
    *,
    db: AsyncSession,
    response: Response,
    user: User,
    request: Request | None = None,
    set_cookies: bool = True,
) -> AuthTokens:
    ensure_user_active(user)

    now = utc_now()
    session_id = create_token_jti()
    token_payload = build_auth_payload(user)
    access_token = await create_access_token({**token_payload, "sid": session_id})
    refresh_token, refresh_jti, expires_at = await create_refresh_token(token_payload, session_id=session_id)

    session = UserSession(
        user_id=user.id,
        session_id=session_id,
        refresh_jti=refresh_jti,
        refresh_token_hash=hash_token(refresh_token),
        user_agent=_request_user_agent(request),
        ip_address=_request_ip(request),
        expires_at=expires_at,
    )
    user.last_login_at = now
    db.add(session)
    await db.commit()
    await cleanup_auth_sessions_if_due(db)
    await db.refresh(user)

    if set_cookies:
        set_auth_cookies(response, access_token=access_token, refresh_token=refresh_token)
    return AuthTokens(access_token=access_token, refresh_token=refresh_token)


async def refresh_auth_session(
    *,
    db: AsyncSession,
    response: Response,
    refresh_token: str | None,
    request: Request | None = None,
    set_cookies: bool = True,
) -> tuple[User, AuthTokens]:
    if not refresh_token:
        raise UnauthorizedError("未找到刷新令牌")

    payload = await verify_token(refresh_token, token_type="refresh")
    account = _require_string_claim(payload, "sub", "刷新令牌无效")
    session_id = _require_string_claim(payload, "sid", "刷新令牌缺少会话标识")
    refresh_jti = _require_string_claim(payload, "jti", "刷新令牌缺少 jti")

    user = await get_user_by_account(db=db, account=account)
    if user is None:
        raise UnauthorizedError("用户不存在")
    ensure_user_active(user)

    session = await _get_session_by_sid(
        db=db,
        user_id=user.id,
        session_id=session_id,
        for_update=True,
    )
    try:
        _validate_refresh_session(session=session, refresh_token=refresh_token, refresh_jti=refresh_jti)
    except UnauthorizedError:
        if session is not None:
            await db.commit()
        raise

    token_payload = build_auth_payload(user)
    access_token = await create_access_token({**token_payload, "sid": session_id})
    new_refresh_token, new_refresh_jti, expires_at = await create_refresh_token(
        token_payload,
        session_id=session_id,
    )

    now = utc_now()
    session.refresh_jti = new_refresh_jti
    session.refresh_token_hash = hash_token(new_refresh_token)
    session.expires_at = expires_at
    session.last_used_at = now
    session.ip_address = _request_ip(request) or session.ip_address
    await db.commit()
    await cleanup_auth_sessions_if_due(db, now=now)
    await db.refresh(user)

    if set_cookies:
        set_auth_cookies(response, access_token=access_token, refresh_token=new_refresh_token)
    return user, AuthTokens(access_token=access_token, refresh_token=new_refresh_token)


async def authenticate_active_user_session(
    *,
    db: AsyncSession,
    account: str,
    session_id: str,
) -> User:
    """一次 LEFT OUTER JOIN 校验账号存在、启用且会话有效，消灭每请求 2 次串行认证查询。"""
    stmt = (
        select(User, UserSession)
        .outerjoin(
            UserSession,
            and_(
                UserSession.user_id == User.id,
                UserSession.session_id == session_id,
            ),
        )
        .where(User.account == account)
        .limit(1)
    )
    row = (await db.execute(stmt)).first()
    if row is None:
        raise UnauthorizedError("Could not validate credentials")
    user, session = row[0], row[1]
    ensure_user_active(user)
    _validate_active_session_state(session)
    return user


async def revoke_auth_session(*, db: AsyncSession, refresh_token: str | None) -> None:
    if not refresh_token:
        return

    try:
        payload = await verify_token(refresh_token, token_type="refresh")
        account = _require_string_claim(payload, "sub", "刷新令牌无效")
        session_id = _require_string_claim(payload, "sid", "刷新令牌缺少会话标识")
    except UnauthorizedError:
        return

    user = await get_user_by_account(db=db, account=account)
    if user is None:
        return

    session = await _get_session_by_sid(
        db=db,
        user_id=user.id,
        session_id=session_id,
        for_update=True,
    )
    if session is None or session.revoked_at is not None:
        return

    session.revoked_at = utc_now()
    await db.commit()
    await cleanup_auth_sessions_if_due(db)


async def _mark_user_sessions_revoked(
    *,
    db: AsyncSession,
    user_id: int,
    revoke_at: datetime,
) -> int:
    stmt = (
        update(UserSession)
        .where(
            UserSession.user_id == user_id,
            UserSession.revoked_at.is_(None),
        )
        .values(revoked_at=revoke_at)
    )
    result = await db.execute(stmt)
    return int(getattr(result, "rowcount", 0) or 0)


async def cleanup_auth_sessions_if_due(
    db: AsyncSession,
    *,
    now: datetime | None = None,
    interval: timedelta = AUTH_SESSION_CLEANUP_INTERVAL,
    revoked_retention_days: int = AUTH_SESSION_REVOKED_RETENTION_DAYS,
) -> int:
    global _last_auth_session_cleanup_at

    cleanup_at = now or utc_now()
    if (
        _last_auth_session_cleanup_at is not None
        and cleanup_at - _last_auth_session_cleanup_at < interval
    ):
        return 0

    _last_auth_session_cleanup_at = cleanup_at
    try:
        return await cleanup_auth_sessions(
            db,
            now=cleanup_at,
            revoked_retention_days=revoked_retention_days,
        )
    except Exception:
        await db.rollback()
        logger.warning("Auth session cleanup failed", exc_info=True)
        return 0


async def cleanup_auth_sessions(
    db: AsyncSession,
    *,
    now: datetime | None = None,
    revoked_retention_days: int = AUTH_SESSION_REVOKED_RETENTION_DAYS,
) -> int:
    cleanup_at = now or utc_now()
    revoked_before = cleanup_at - timedelta(days=revoked_retention_days)
    stmt = delete(UserSession).where(
        or_(
            UserSession.expires_at < cleanup_at,
            (UserSession.revoked_at.is_not(None)) & (UserSession.revoked_at < revoked_before),
        )
    )
    result = await db.execute(stmt)
    await db.commit()
    return int(getattr(result, "rowcount", 0) or 0)


async def _get_session_by_sid(
    *,
    db: AsyncSession,
    user_id: int,
    session_id: str,
    for_update: bool = False,
) -> UserSession | None:
    stmt = select(UserSession).where(
        UserSession.user_id == user_id,
        UserSession.session_id == session_id,
    )
    if for_update:
        stmt = stmt.with_for_update()
    result = await db.execute(stmt)
    return result.scalars().first()


def _validate_refresh_session(
    *,
    session: UserSession | None,
    refresh_token: str,
    refresh_jti: str,
) -> None:
    try:
        _validate_active_session_state(session)
    except UnauthorizedError as exc:
        if session is not None and exc.code == "AUTH_SESSION_EXPIRED":
            session.revoked_at = utc_now()
        raise

    if session.refresh_jti != refresh_jti or session.refresh_token_hash != hash_token(refresh_token):
        session.revoked_at = utc_now()
        raise UnauthorizedError("刷新令牌已被复用", code="REFRESH_TOKEN_REUSED")


def _validate_active_session_state(session: UserSession | None) -> None:
    if session is None:
        raise UnauthorizedError("登录会话不存在或已失效", code="AUTH_SESSION_NOT_FOUND")

    if session.revoked_at is not None:
        raise UnauthorizedError("登录会话已失效", code="AUTH_SESSION_REVOKED")

    if _as_aware_utc(session.expires_at) <= utc_now():
        raise UnauthorizedError("登录会话已过期", code="AUTH_SESSION_EXPIRED")


def _require_string_claim(payload: TokenPayload, key: str, message: str) -> str:
    value = payload.get(key)
    if not isinstance(value, str) or not value:
        raise UnauthorizedError(message)
    return value


def _request_user_agent(request: Request | None) -> str | None:
    if request is None:
        return None
    user_agent = request.headers.get("user-agent")
    return user_agent[:512] if user_agent else None


def _request_ip(request: Request | None) -> str | None:
    if request is None:
        return None

    forwarded_for = request.headers.get("x-forwarded-for")
    if forwarded_for:
        return forwarded_for.split(",", 1)[0].strip()[:64] or None

    if request.client is None:
        return None
    return request.client.host[:64]


def _as_aware_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)
