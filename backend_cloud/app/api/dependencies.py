from fastapi import Depends, Header, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import UnauthorizedError
from app.core.security import verify_token
from app.db.database import AsyncSessionLocal, get_async_db
from app.models.auth import User
from app.services.auth_service import authenticate_active_user_session


async def _authenticate_user(
    *,
    db: AsyncSession,
    request: Request,
    authorization: str | None,
) -> User:
    token: str | None = None
    if authorization and authorization.startswith("Bearer "):
        token = authorization.split("Bearer ", 1)[1].strip()
    else:
        token = request.cookies.get("access_token")

    if not token:
        raise UnauthorizedError("Could not validate credentials")

    payload = await verify_token(token, token_type="access")
    account = payload.get("sub")
    if not isinstance(account, str) or not account:
        raise UnauthorizedError("Could not validate credentials")

    session_id = payload.get("sid")
    if not isinstance(session_id, str) or not session_id:
        raise UnauthorizedError(
            "Access token is missing session",
            code="TOKEN_MISSING_SESSION",
        )

    return await authenticate_active_user_session(
        db=db,
        account=account,
        session_id=session_id,
    )


async def get_current_user(
    request: Request,
    authorization: str | None = Header(None, description="Bearer Token"),
    db: AsyncSession = Depends(get_async_db),
) -> User:
    return await _authenticate_user(
        db=db,
        request=request,
        authorization=authorization,
    )


async def get_current_user_without_session_hold(
    request: Request,
    authorization: str | None = Header(None, description="Bearer Token"),
) -> User:
    """Authenticate via a short-lived DB session and release it before long-lived streaming begins."""
    async with AsyncSessionLocal() as db:
        return await _authenticate_user(
            db=db,
            request=request,
            authorization=authorization,
        )
