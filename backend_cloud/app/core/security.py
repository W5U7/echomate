import hashlib
import hmac
from datetime import datetime, timedelta, timezone
from collections.abc import Mapping
from typing import Literal, TypeAlias
from uuid import uuid4

from fastapi import Response
from jose import ExpiredSignatureError, JWTError, jwt
from passlib.context import CryptContext

from .config import settings
from .errors import TokenExpiredError, UnauthorizedError


pwd_context = CryptContext(schemes=["pbkdf2_sha256"])
JWT_ALGORITHM = "HS256"
ACCESS_TOKEN_TTL = timedelta(minutes=30)
REFRESH_TOKEN_TTL = timedelta(days=7)

TokenClaimValue: TypeAlias = str | int | float | bool | None
TokenPayload: TypeAlias = dict[str, TokenClaimValue]
TokenType: TypeAlias = Literal["access", "refresh"]
CookieParams: TypeAlias = dict[str, bool | str | int | None]


def hash_password(plain_password: str) -> str:
    """Hash a plain-text password."""
    return pwd_context.hash(plain_password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plain-text password against the stored hash."""
    return pwd_context.verify(plain_password, hashed_password)


def utc_now() -> datetime:
    """Return the current UTC time."""
    return datetime.now(timezone.utc)


def create_token_jti() -> str:
    """Create a unique JWT ID."""
    return str(uuid4())


def hash_token(token: str) -> str:
    """Hash a token before storing it server-side."""
    return hmac.new(
        settings.SECRET_KEY.encode("utf-8"),
        token.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


async def verify_token(token: str, token_type: TokenType = "access") -> TokenPayload:
    """Validate and decode a JWT."""
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[JWT_ALGORITHM])
        payload_type = payload.get("type")
        if payload_type is None:
            raise UnauthorizedError(
                f"{token_type.capitalize()} token is missing type",
                code="TOKEN_MISSING_TYPE",
                details={"token_type": token_type},
            )
        if payload_type != token_type:
            raise UnauthorizedError(
                f"Token type mismatch: expected {token_type}, got {payload_type}",
                code="TOKEN_TYPE_MISMATCH",
                details={"token_type": token_type, "payload_type": payload_type},
            )
        if payload.get("exp") is None:
            raise UnauthorizedError(
                f"{token_type.capitalize()} token is missing exp",
                code="TOKEN_MISSING_EXP",
                details={"token_type": token_type},
            )
        return payload
    except ExpiredSignatureError as exc:
        raise TokenExpiredError(
            f"{token_type.capitalize()} token has expired",
            details={"token_type": token_type},
        ) from exc
    except JWTError as exc:
        raise UnauthorizedError(
            f"Could not validate {token_type} token",
            code="INVALID_TOKEN",
            details={"token_type": token_type},
        ) from exc


async def create_access_token(data: Mapping[str, TokenClaimValue], expires_delta: timedelta | None = None) -> str:
    """Create an access token."""
    to_encode = data.copy()
    expire = utc_now() + (expires_delta or ACCESS_TOKEN_TTL)
    to_encode.update({"exp": expire.timestamp(), "type": "access"})
    to_encode.setdefault("jti", create_token_jti())
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=JWT_ALGORITHM)


async def create_refresh_token(
    data: Mapping[str, TokenClaimValue],
    *,
    session_id: str,
    jti: str | None = None,
) -> tuple[str, str, datetime]:
    """Create a refresh token."""
    to_encode = data.copy()
    expire = utc_now() + REFRESH_TOKEN_TTL
    refresh_jti = jti or create_token_jti()
    to_encode.update(
        {
            "exp": expire.timestamp(),
            "type": "refresh",
            "sid": session_id,
            "jti": refresh_jti,
        }
    )
    token = jwt.encode(to_encode, settings.SECRET_KEY, algorithm=JWT_ALGORITHM)
    return token, refresh_jti, expire


def _cookie_params(*, max_age: int | None = None) -> CookieParams:
    """Build cookie settings."""
    return {
        "httponly": True,
        "secure": settings.cookie_secure_effective,
        "samesite": "lax",
        "path": "/",
        "max_age": max_age,
    }


def set_auth_cookies(response: Response, *, access_token: str, refresh_token: str) -> None:
    """Set access and refresh cookies."""
    response.set_cookie(
        key="access_token",
        value=access_token,
        **_cookie_params(max_age=int(ACCESS_TOKEN_TTL.total_seconds())),
    )
    response.set_cookie(
        key="refresh_token",
        value=refresh_token,
        **_cookie_params(max_age=int(REFRESH_TOKEN_TTL.total_seconds())),
    )


def clear_auth_session(response: Response) -> None:
    """Clear authentication cookies."""
    cookie_params = {
        "httponly": True,
        "secure": settings.cookie_secure_effective,
        "samesite": "lax",
        "path": "/",
    }
    response.delete_cookie(key="access_token", **cookie_params)
    response.delete_cookie(key="refresh_token", **cookie_params)
